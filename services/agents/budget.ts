import {
  trialTokenLimit,
  type AgentBudget,
  type AgentFunding,
  type TrialRun,
} from "../../packages/agent-runtime";
import { reservedTokens } from "./plans";

// A missing setting is distinct from an invalid or empty setting. Accept
// cents for caps and up to six decimal places per million tokens for rates.
function scaled(value: string | undefined, digits: number): number | null {
  if (value === undefined) return null;
  if (!/^\d{1,9}(?:\.\d{1,6})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > digits) return NaN;
  return Number(whole + fraction.padEnd(digits, "0"));
}
function fundingPolicy(): AgentFunding | undefined | null {
  const rate = scaled(process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION, 6);
  const study = scaled(process.env.SIMULA_AGENT_STUDY_LIMIT_BRL, 2);
  const workspace = scaled(process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL, 2);
  if (rate === null && study === null && workspace === null) return undefined;
  if (!rate || Number.isNaN(study) || Number.isNaN(workspace)) return null;
  return {
    rateMicrosBRL: rate,
    studyLimitCents: study,
    workspaceLimitCents: workspace,
  };
}

// Recheck the policy on the per-trial poll. An in-flight run authorized with
// different limits must stop; no scan of all prior evidence is needed here.
export function budgetAllowed(run: TrialRun) {
  const policy = fundingPolicy();
  if (policy === null) return false;
  return (
    run.funding?.rateMicrosBRL === policy?.rateMicrosBRL &&
    run.funding?.studyLimitCents === policy?.studyLimitCents &&
    run.funding?.workspaceLimitCents === policy?.workspaceLimitCents
  );
}

function reserveCents(tokens: number, rateMicrosBRL: number) {
  // 1,000,000 tokens per rate and 10,000 microreais per cent.
  const scale = 10_000_000_000n;
  return (BigInt(tokens) * BigInt(rateMicrosBRL) + scale - 1n) / scale;
}

export function financialBudget(runs: TrialRun[], studyId?: string, count = 0) {
  const policy = fundingPolicy();
  const budget: AgentBudget = {
    maxRateBRL: null,
    studyLimitBRL: null,
    workspaceLimitBRL: null,
    studyReservedBRL: {},
    workspaceReservedBRL: null,
    runReserveBRL: null,
    blocked: policy === null,
  };
  if (!policy)
    return {
      budget,
      funding: undefined,
      error:
        policy === null
          ? "Configuração financeira inválida. Confira a tarifa máxima e os limites em reais."
          : undefined,
    };
  const perRun = reserveCents(trialTokenLimit, policy.rateMicrosBRL);
  let workspace = 0n;
  const studies = new Map<string, bigint>();
  for (const run of runs) {
    const held = reserveCents(
      reservedTokens(run),
      run.funding?.rateMicrosBRL ?? policy.rateMicrosBRL,
    );
    workspace += held;
    if (run.studyId)
      studies.set(run.studyId, (studies.get(run.studyId) ?? 0n) + held);
  }
  budget.maxRateBRL = policy.rateMicrosBRL / 1_000_000;
  budget.studyLimitBRL =
    policy.studyLimitCents === null ? null : policy.studyLimitCents / 100;
  budget.workspaceLimitBRL =
    policy.workspaceLimitCents === null
      ? null
      : policy.workspaceLimitCents / 100;
  budget.studyReservedBRL = Object.fromEntries(
    [...studies].map(([id, cents]) => [id, Number(cents) / 100]),
  );
  budget.workspaceReservedBRL = Number(workspace) / 100;
  budget.runReserveBRL = Number(perRun) / 100;
  const requested = BigInt(count) * perRun;
  let error: string | undefined;
  if (
    studyId &&
    policy.studyLimitCents !== null &&
    (studies.get(studyId) ?? 0n) + requested > BigInt(policy.studyLimitCents)
  )
    error =
      "O limite em reais deste estudo não cobre as tentativas solicitadas.";
  if (
    policy.workspaceLimitCents !== null &&
    workspace + requested > BigInt(policy.workspaceLimitCents)
  )
    error =
      "O limite em reais deste laboratório não cobre as tentativas solicitadas.";
  return { budget, funding: policy, error };
}
