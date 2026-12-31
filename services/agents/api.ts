import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { get, put, list, insertBatch } from "../../apps/web/lib/db";
import {
  agentEnabled,
  compatibleTrial,
  allowedBookingAction,
  executorPersona,
  eventSchema,
  resultSchema,
  evaluate,
  replayBooking,
  trialTokenLimit,
  type TrialRun,
} from "../../packages/agent-runtime";
import {
  studyVersion,
  studySchema,
  hasBookingContrast,
  type Study,
} from "../../packages/studies";
import {
  batchSchema,
  planTrials,
  reservedTokens,
  studyTokenLimit,
  trialActive,
} from "./plans";
import { budgetAllowed, financialBudget } from "./budget";
import { mirrorSubmission, partnerEnabled, partnerState } from "./partner";
export { removeTrialArtifacts } from "./artifacts";
export { trialActive } from "./plans";

const locks = new Set<string>();
export const agentsBusy = (workspace: string) => locks.has(workspace);
const json = (v: unknown, status = 200) =>
  NextResponse.json(v, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => json({ error }, status);

type Access = { batchId: string; hash: string; expiresAt: string };
const digest = (key: string) => createHash("sha256").update(key).digest();
function issue(workspace: string, batchId: string) {
  const key = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
  return {
    record: { batchId, hash: digest(key).toString("hex"), expiresAt },
    response: { token: workspace + "." + key, batchId, expiresAt },
  };
}

function executable(run: TrialRun) {
  // The worker gets neither study display names nor prior action evidence.
  const { variantName, funding, ...data } = run;
  return { ...data, persona: executorPersona(run), events: [] };
}
export function createAgentAccess(storage = { get, put, list, insertBatch }) {
  const handler = createAgentHandler(storage);
  return async function handleAgentAccess(req: NextRequest, path: string[]) {
    const match = /^Bearer ([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
      req.headers.get("authorization") ?? "",
    );
    const denied = () =>
      fail("Credencial do executor inválida ou expirada.", 401);
    if (!match) return denied();
    const [, workspace, key] = match;
    const access = await storage.get<Access>(
      workspace,
      "agent_access",
      "current",
    );
    if (
      !access ||
      !access.batchId ||
      !(Date.parse(access.expiresAt) > Date.now()) ||
      !/^[a-f0-9]{64}$/.test(access.hash) ||
      !timingSafeEqual(digest(key), Buffer.from(access.hash, "hex"))
    )
      return denied();
    if (
      !(req.method === "GET" && path.length <= 1) &&
      !(
        req.method === "POST" &&
        path.length === 2 &&
        ["claim", "event", "result"].includes(path[1])
      )
    )
      return fail("A credencial serve apenas para executar o lote.", 403);
    return handler(req, workspace, path, access.batchId);
  };
}

export function createAgentHandler(storage = { get, put, list, insertBatch }) {
  const { get, put, list } = storage;
  return async function handleAgents(
    req: NextRequest,
    workspace: string,
    path: string[],
    scope?: string,
  ) {
    const [id, op] = path;
    const enabled = agentEnabled();
    const visible = (run: TrialRun) => !scope || scope === run.batchId;
    const show = (run: TrialRun) => (scope ? executable(run) : run);
    const one = async () => {
      const run = await get<TrialRun>(workspace, "agent_trial", id);
      if (run && visible(run)) return run;
    };
    const missing = () => fail("Execução não encontrada.", 404);
    if (req.method === "GET") {
      if (!id) {
        const runs = await list<TrialRun>(workspace, "agent_trial");
        return json({
          enabled,
          partnerEnabled: partnerEnabled(),
          studyTokenLimit: studyTokenLimit(),
          ...(scope ? {} : { budget: financialBudget(runs).budget }),
          runs: runs.filter(visible).map(show),
        });
      }
      const run = await one();
      return run && path.length === 1
        ? json({
            enabled,
            budgetAllowed: run.status !== "running" || budgetAllowed(run),
            run: show(run),
          })
        : missing();
    }
    if (req.method !== "POST") return fail("Método inválido.", 405);
    if (!enabled && op !== "cancel" && op !== "result")
      return fail("Modo de agentes desativado.", 403);
    if (agentsBusy(workspace))
      return fail("Operação em andamento. Tente novamente.", 409);
    locks.add(workspace);
    try {
      if (path.length === 1 && id === "access") {
        const batch = (await list<TrialRun>(workspace, "agent_trial")).find(
          (r) => r.batchId && (r.status === "ready" || r.status === "running"),
        );
        if (!batch?.batchId)
          return fail("Prepare um lote antes de gerar a credencial.", 409);
        const { record, response } = issue(workspace, batch.batchId);
        await put(workspace, "agent_access", "current", record);
        return json(response);
      }
      if (path.length === 1 && id === "batch") {
        const raw = await req.text();
        const body = batchSchema.parse(raw.trim() ? JSON.parse(raw) : {});
        const existing = await list<TrialRun>(workspace, "agent_trial");
        if (existing.some(trialActive))
          return fail("Finalize ou cancele o lote ativo.", 409);
        let runs: TrialRun[];
        if ("studyId" in body) {
          if (process.env.SIMULA_STUDIES_DISABLED === "true")
            return fail("Estudos desativados.", 403);
          const study = await get<Study>(workspace, "study", body.studyId);
          if (!study || study.id !== body.studyId)
            return fail("Estudo indisponível.", 404);
          if (study.result?.version !== studyVersion)
            return fail("Versão do estudo incompatível.", 409);
          const input = studySchema.parse(study.input);
          if (input.profiles.length !== 3 || input.variants.length !== 2)
            return fail("A jornada requer três perfis e duas alternativas.");
          if (!hasBookingContrast(input))
            return fail(
              "Em Orientação inicial, marque Sim para uma versão e Não para a outra. Revise uma cópia do estudo.",
            );
          if (body.target === "partner" && !partnerEnabled())
            return fail("Sandbox não autorizado.", 403);
          runs = planTrials(
            { ...study, input },
            body.repetitions,
            body.controls,
            body.target,
          );
          const used = existing
            .filter((r) => r.studyId === study.id)
            .reduce((n, r) => n + reservedTokens(r), 0);
          if (used + runs.length * trialTokenLimit > studyTokenLimit())
            return fail(
              "Este lote excede o orçamento restante do estudo.",
              409,
            );
        } else runs = planTrials();
        const check = financialBudget(existing, runs[0].studyId, runs.length);
        if (check.error) return fail(check.error, 409);
        await storage.insertBatch(workspace, "agent_trial", runs);
        return json({ runs });
      }
      if (path.length !== 2) return missing();
      const run = await one();
      if (!run) return missing();
      if (op === "cancel") {
        if (run.status !== "ready" && run.status !== "running")
          return fail("Execução encerrada.", 409);
        run.cancelRequested = true;
        run.status = "cancelled";
      } else if (op === "claim") {
        if (
          run.status !== "ready" ||
          !compatibleTrial(run) ||
          (run.target === "partner" && !partnerEnabled())
        )
          return fail("Execução indisponível ou incompatível.", 409);
        const existing = await list<TrialRun>(workspace, "agent_trial");
        const check = financialBudget(existing, run.studyId, 1);
        if (check.error) return fail(check.error, 409);
        if (check.funding) run.funding = check.funding;
        if (run.studyId) {
          const used = existing
            .filter((r) => r.studyId === run.studyId)
            .reduce((n, r) => n + reservedTokens(r), 0);
          if (used + trialTokenLimit > studyTokenLimit())
            return fail("O orçamento do estudo não cobre esta tentativa.", 409);
        }
        run.status = "running";
        run.claimedAt = new Date().toISOString();
      } else if (op === "event") {
        if (
          run.status !== "running" ||
          run.cancelRequested ||
          run.error ||
          (run.claimedAt && Date.now() - Date.parse(run.claimedAt) > 120000)
        )
          return fail("Execução encerrada ou cancelada.", 409);
        const event = eventSchema.parse(await req.json());
        if (
          event.step !== run.events.length + 1 ||
          run.tokens + event.tokens > trialTokenLimit ||
          (event.screenshot &&
            event.screenshot !== run.id + "-" + event.step + ".png") ||
          run.events.at(-1)?.action.type === "finish"
        )
          return fail("Sequência, evidência ou orçamento inválido.", 409);
        if (run.studyId && !allowedBookingAction(event.action))
          return fail("Ação fora da missão.");
        run.events.push(event);
        run.tokens += event.tokens;
        if (run.target === "partner") {
          try {
            await mirrorSubmission(run);
          } catch {
            event.result = "Falha ao confirmar no sandbox. Não repita a ação.";
            run.error = event.result;
            await put(workspace, "agent_trial", id, run);
            return fail(event.result, 502);
          }
        }
      } else if (op === "result") {
        if (
          run.finishedAt ||
          (run.status !== "running" &&
            !(run.status === "cancelled" && run.cancelRequested))
        )
          return fail("Execução não está ativa.", 409);
        const result = resultSchema.parse(await req.json());
        run.outcome =
          run.cancelRequested || !enabled ? "cancelled" : result.outcome;
        run.finalState = result.state;
        run.model = result.model;
        run.error ??= result.error;
        run.durationMs = result.durationMs;
        run.tokens = Math.max(run.tokens, result.tokens ?? 0);
        run.evaluation = evaluate(result.state);
        if (run.studyId) {
          const checks = run.evaluation.checks;
          checks.events =
            !run.error && evaluate(replayBooking(run.events)).success;
          if (result.durationMs > 120000 && run.outcome === "finished")
            run.outcome = "timeout";
          if (run.target === "partner" && run.outcome !== "cancelled") {
            try {
              run.finalState = await partnerState(run);
              checks.partner = evaluate(run.finalState).success;
            } catch {
              checks.partner = false;
              run.error = "Verificação independente indisponível.";
              run.outcome = "executor_error";
            }
          }
          if (run.tokens > trialTokenLimit && run.outcome !== "cancelled")
            run.outcome = "token_limit";
        }
        if (run.outcome !== "finished") run.evaluation.checks.completed = false;
        run.evaluation.success = Object.values(run.evaluation.checks).every(
          Boolean,
        );
        run.finishedAt = new Date().toISOString();
        run.status =
          run.outcome === "cancelled"
            ? "cancelled"
            : run.outcome === "finished"
              ? "completed"
              : "failed";
      } else return fail("Operação inválida.", 404);
      await put(workspace, "agent_trial", id, run);
      return json({ run: show(run) });
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError)
        return fail("Dados da jornada inválidos.");
      throw error;
    } finally {
      locks.delete(workspace);
    }
  };
}
export const handleAgents = createAgentHandler();
export const handleAgentAccess = createAgentAccess();
