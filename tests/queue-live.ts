// Explicit integration test. Refuse hosted databases even when a key is present.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { processSimulation } from "../services/workers/simulation";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Simulation, CustomerDecision } from "../packages/contracts";
import { engineVersion } from "../packages/simulation-core";
import { get, list, put, remove } from "../apps/web/lib/db";
import { encodeRecord } from "../apps/web/lib/storage-codec";
import { supabaseAdmin } from "../apps/web/lib/supabase";
import {
  enqueueSimulation, queueBusy, cancelSimulation,
  claimSimulation, heartbeat, writeLeased, runOne, processClaim,
} from "../services/queue";

const workspace = randomBytes(32).toString("hex");
const datasetId = randomUUID();
const datasetVersion = randomUUID();
const total = 251;

function sample(): Simulation {
  return {
    id: randomUUID(), engineVersion, datasetId, datasetVersion, total,
    status: "ready", processed: 0, segments: [], seed: 42,
    createdAt: new Date().toISOString(),
    offer: {
      id: randomUUID(), title: "Serviço", category: "A", price: 1,
      description: "Oferta de teste", kind: "service", humanReviewed: true,
      statedBenefits: [], unknowns: [], inferredHypotheses: [],
    },
    scenarios: [{ id: "current", name: "Atual", price: 1 }],
    aggregates: { current: { buy: 0, undecided: 0, reject: 0 } },
    insufficient: {}, segmentInsufficient: {},
  };
}

async function status(id: string) {
  const { data, error } = await supabaseAdmin().from("simula_queue")
    .select("status,attempts,total_attempts").eq("workspace", workspace)
    .eq("simulation_id", id).maybeSingle();
  assert.equal(error, null);
  return data;
}

async function main() {
  assert.equal(process.env.SIMULA_LOCAL_SUPABASE, "true");
  assert.equal(process.env.SIMULA_QUEUE_MODE, "true");
  assert.equal(new URL(process.env.SUPABASE_URL!).hostname, "127.0.0.1");
  await put(workspace, "workspace", "info", { name: "Teste isolado de fila" });
  try {
    await put(workspace, "dataset", datasetId, {
      version: datasetVersion,
      profiles: Array.from({ length: total }, (_, index) => ({
        id: String(index), segmentId: "Teste", purchaseHistoryIds: [],
        features: { usualPriceRange: [1, 5], favoriteCategories: ["A"], ordersCount: 1 },
      })),
    });
    const a = sample();
    await Promise.all([enqueueSimulation(workspace, a.id, a), enqueueSimulation(workspace, a.id, a)]);
    assert.equal(await queueBusy(workspace), true);
    const b = sample();
    await assert.rejects(() => enqueueSimulation(workspace, b.id, b), /Aguarde/);
    assert.equal(await get(workspace, "simulation", b.id), undefined);
    const worker = () => promisify(execFile)(process.execPath, [
      "--conditions=react-server", "--import", "tsx", "-e",
      "require('./services/queue').runOne(process.argv[1]).then(console.log)", workspace,
    ]);
    const racers = await Promise.all([worker(), worker()]);
    assert.deepEqual(racers.map(r => r.stdout.trim()).sort(), ["false", "true"]);
    assert.equal(await queueBusy(workspace), false);
    await enqueueSimulation(workspace, a.id);
    assert.deepEqual(await status(a.id), { status: "completed", attempts: 1, total_attempts: 1 });
    assert.equal((await get<Simulation>(workspace, "simulation", a.id))?.processed, total);
    console.log("PASS simultaneous workers, one workspace slot, duplicate enqueue and completion");

    await enqueueSimulation(workspace, b.id, b);
    const lost = await claimSimulation(workspace, 1);
    assert.ok(lost);
    await assert.rejects(() => processSimulation(workspace, b.id, {
      get,
      async put(_scope, kind, id, data) {
        await writeLeased(lost, kind, id, data);
        if (kind === "simulation" && (data as Simulation).processed === 250)
          throw Error("Worker interrompido");
      },
    }), /interrompido/);
    assert.equal((await get<Simulation>(workspace, "simulation", b.id))?.processed, 250);
    await sleep(450);
    assert.equal(await heartbeat(lost), true);
    await sleep(630);
    assert.equal(await claimSimulation(workspace), null);
    await sleep(600);
    await assert.rejects(() => writeLeased(lost, "events", b.id + ":current:0", []));
    const regained = await claimSimulation(workspace);
    assert.ok(regained);
    assert.notEqual(regained.lease, lost.lease);
    assert.equal(regained.attempt, 2);
    assert.equal(await heartbeat(lost), false);
    await assert.rejects(() => writeLeased(lost, "simulation", b.id, b));
    await processClaim(regained);
    assert.equal((await status(b.id))?.status, "completed");
    const resumed = await get<Simulation>(workspace, "simulation", b.id);
    assert.equal(resumed?.processed, total);
    assert.equal(resumed?.aggregates.current.buy, total);
    console.log("PASS heartbeat, orphan lease expiry, reclamation and stale write refusal");

    const c = sample();
    await enqueueSimulation(workspace, c.id, c);
    const cancel = await claimSimulation(workspace);
    assert.ok(cancel);
    assert.equal(await cancelSimulation(workspace, c.id), true);
    assert.equal(await cancelSimulation(workspace, c.id), true);
    assert.equal(await queueBusy(workspace), false);
    await assert.rejects(() => writeLeased(cancel, "simulation", c.id, c));
    assert.equal((await get<Simulation>(workspace, "simulation", c.id))?.status, "partial_failure");
    await enqueueSimulation(workspace, c.id);
    await runOne(workspace);
    assert.equal((await status(c.id))?.status, "completed");
    assert.equal((await status(c.id))?.total_attempts, 2);
    assert.equal(await cancelSimulation(workspace, c.id), false);
    console.log("PASS cancellation, idempotency, explicit resume, completed records preserved");

    const badVersion = { ...sample(), engineVersion: "unavailable" };
    await put(workspace, "simulation", badVersion.id, badVersion);
    await assert.rejects(() => enqueueSimulation(workspace, badVersion.id), /incompatível/);
    assert.deepEqual(await get(workspace, "simulation", badVersion.id), badVersion);
    assert.equal(await status(badVersion.id), null);
    // Simulate an older server enqueueing right before an upgrade.
    const legacy = { ...sample(), engineVersion: "retired-engine" };
    const scheduled = await supabaseAdmin().rpc("simula_enqueue", {
      p_workspace: workspace, p_id: legacy.id, p_version: legacy.engineVersion,
      p_initial: encodeRecord(legacy),
    });
    assert.equal(scheduled.error, null);
    assert.equal(scheduled.data, "ready");
    assert.equal(await claimSimulation(workspace), null);
    assert.equal(await queueBusy(workspace), true);
    assert.equal(await cancelSimulation(workspace, legacy.id), true, "Cancel retired version");
    const cancelled = await get<Simulation>(workspace, "simulation", legacy.id);
    assert.equal(cancelled?.engineVersion, legacy.engineVersion);
    assert.equal(cancelled?.status, "partial_failure");
    assert.equal(await queueBusy(workspace), false);
    await assert.rejects(() => enqueueSimulation(workspace, legacy.id), /incompatível/);

    const change = sample();
    await enqueueSimulation(workspace, change.id, change);
    const changed = { ...change, engineVersion: "another" };
    await put(workspace, "simulation", change.id, changed);
    assert.equal(await claimSimulation(workspace), null);
    assert.deepEqual(await get(workspace, "simulation", change.id), changed);
    assert.equal(await queueBusy(workspace), false);
    console.log("PASS incompatible versions before enqueue and after scheduling");

    const exhausted = sample();
    await enqueueSimulation(workspace, exhausted.id, exhausted);
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal((await claimSimulation(workspace, 1))?.attempt, attempt);
      await sleep(1100);
    }
    assert.equal(await claimSimulation(workspace), null);
    assert.equal((await status(exhausted.id))?.status, "failed");
    assert.equal((await get<Simulation>(workspace, "simulation", exhausted.id))?.status, "partial_failure");
    assert.equal(await queueBusy(workspace), false);
    console.log("PASS three attempts including lost workers, recoverable partial failure");

    const decisions = (await list<CustomerDecision[]>(workspace, "decisions")).flat();
    assert.equal(decisions.length, total * 3);
    assert.equal(new Set(decisions.map(d => d.simulationId + ":" + d.customerId)).size, decisions.length);
  } finally {
    await remove(workspace);
    assert.equal(await queueBusy(workspace), false);
    assert.equal((await list(workspace, "simulation")).length, 0);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Falha ao testar fila.");
  process.exitCode = 1;
});
