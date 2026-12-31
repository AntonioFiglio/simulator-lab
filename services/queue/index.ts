import "server-only";
import { z } from "zod";
import type { Simulation } from "../../packages/contracts";
import { engineVersion } from "../../packages/simulation-core";
import { assertEngineVersion } from "../../packages/simulation-core/version";
import { get } from "../../apps/web/lib/db";
import { encodeRecord } from "../../apps/web/lib/storage-codec";
import { storageFailure, supabaseAdmin } from "../../apps/web/lib/supabase";
import type { Database } from "../../apps/web/lib/supabase.types";
import { processSimulation } from "../workers/simulation";

export const isQueueEnabled = () => process.env.SIMULA_QUEUE_MODE === "true";

function requireQueue() {
  if (!isQueueEnabled()) throw Error("Fila de simulações desativada.");
}

export async function queueBusy(workspace: string) {
  if (!isQueueEnabled()) return false;
  const { data, error } = await supabaseAdmin().from("simula_queue")
    .select("simulation_id").eq("workspace", workspace)
    .in("status", ["ready", "leased"]).limit(1);
  if (error) storageFailure(error);
  return !!data?.length;
}

/** Pass initial only on creation. Explicit resume always uses the stored checkpoint. */
export async function enqueueSimulation(workspace: string, id: string, initial?: Simulation) {
  requireQueue();
  const sim = initial ?? await get<Simulation>(workspace, "simulation", id);
  if (!sim || sim.id !== id) throw Error("Simulação não encontrada.");
  if (sim.status === "completed") return;
  assertEngineVersion(sim.engineVersion);
  const { data, error } = await supabaseAdmin().rpc("simula_enqueue", {
    p_workspace: workspace, p_id: id, p_version: engineVersion,
    p_initial: initial ? encodeRecord(initial) : null,
  });
  if (error) storageFailure(error);
  if (data === "busy") throw Error("Aguarde a simulação atual terminar.");
  if (data === "missing") throw Error("Espaço ou simulação indisponível.");
  if (data === "incompatible")
    throw Error("Versão incompatível com a fila. Preserve esta execução e crie uma nova.");
  if (!data || !["ready", "exists", "completed"].includes(data))
    throw Error("Não foi possível agendar a simulação.");
}

const leaseSchema = z.object({
  workspace: z.string().regex(/^[a-f0-9]{64}$/),
  id: z.string().min(1),
  lease: z.string().uuid(),
  attempt: z.number().int().min(1).max(3),
  seconds: z.number().int().min(1).max(300),
});
type Lease = z.infer<typeof leaseSchema>;

export async function claimSimulation(workspace?: string, seconds = 60) {
  requireQueue();
  const { data, error } = await supabaseAdmin().rpc("simula_claim", {
    p_version: engineVersion, p_seconds: seconds, p_workspace: workspace,
  });
  if (error) storageFailure(error);
  return data === null ? null : leaseSchema.parse(data);
}

type Action = Database["public"]["Functions"]["simula_queue_action"]["Args"];
async function action(
  target: Pick<Lease, "workspace" | "id"> & Partial<Pick<Lease, "lease">>,
  args: Omit<Action, "p_workspace" | "p_id" | "p_version" | "p_lease">,
) {
  requireQueue();
  const { data, error } = await supabaseAdmin().rpc("simula_queue_action", {
    p_workspace: target.workspace, p_id: target.id, p_version: engineVersion,
    p_lease: target.lease, ...args,
  });
  if (error) storageFailure(error);
  return data === true;
}

export function cancelSimulation(workspace: string, id: string) {
  return action({ workspace, id }, { p_op: "cancel" });
}

export function heartbeat(job: Lease) {
  return action(job, { p_op: "heartbeat", p_seconds: job.seconds });
}

class LeaseLost extends Error {}
export async function writeLeased(job: Lease, kind: string, key: string, value: unknown) {
  const ok = await action(job, {
    p_op: "put", p_kind: kind, p_key: key, p_data: encodeRecord(value),
  });
  if (!ok) throw new LeaseLost("Reserva expirada ou cancelada.");
}

export async function processClaim(job: Lease) {
  let stopped = false;
  let renewing = false;
  const timer = setInterval(async () => {
    if (stopped || renewing) return;
    renewing = true;
    try {
      stopped = !(await heartbeat(job));
    } catch {
      // A failed renewal does not prove ownership. Stop and let the lease expire.
      stopped = true;
    } finally {
      renewing = false;
    }
  }, Math.floor(job.seconds * 1000 / 3));
  try {
    await processSimulation(job.workspace, job.id, {
      get,
      async put(workspace, kind, key, value) {
        if (stopped || workspace !== job.workspace) throw new LeaseLost();
        await writeLeased(job, kind, key, value);
      },
    });
  } catch (error) {
    // The database atomically retries or releases a terminal failure. If the
    // database itself is unreachable the expiry path handles the same budget.
    if (!(error instanceof LeaseLost) && !stopped)
      await action(job, { p_op: "failure" });
  } finally {
    stopped = true;
    clearInterval(timer);
  }
}

export async function runOne(workspace?: string) {
  const job = await claimSimulation(workspace);
  if (!job) return false;
  await processClaim(job);
  return true;
}
