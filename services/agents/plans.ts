import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  normalized,
  needs,
  onboardingStudy,
  type Study,
} from "../../packages/studies";
import {
  agentVersion,
  studyAgentVersion,
  instruction,
  personas,
  task,
  trialTokenLimit,
  type PersonaSpec,
  type TrialRun,
} from "../../packages/agent-runtime";

export const batchSchema = z.union([
  z.object({}).strict(),
  z
    .object({
      studyId: z.string().uuid(),
      target: z.enum(["fixture", "partner"]).default("fixture"),
      repetitions: z.union([z.literal(1), z.literal(2)]).default(2),
      controls: z.boolean().default(false),
    })
    .strict(),
]);

export function studyTokenLimit() {
  const configured = Number(
    process.env.SIMULA_AGENT_STUDY_TOKEN_LIMIT ?? 24 * trialTokenLimit,
  );
  return Number.isSafeInteger(configured) && configured >= 0 ? configured : 0;
}

// Until providers can reconcile partial calls, reserve the entire episode
// after a claim, including interrupted or unmetered attempts.
export function reservedTokens(run: TrialRun) {
  return run.claimedAt
    ? Math.max(run.tokenLimit ?? trialTokenLimit, run.tokens)
    : run.tokens;
}

export function trialActive(run: TrialRun) {
  if (run.status === "ready" || run.status === "running") return true;
  return (
    run.status === "cancelled" &&
    !!run.claimedAt &&
    !run.finishedAt &&
    Date.now() - Date.parse(run.claimedAt) < 5 * 60_000
  );
}

const guidance = "Orientação inicial";
const vocabulary = [
  guidance,
  "Três acessos simultâneos",
  "Exportação de reservas",
];
function role(study: Study, index: number, control: boolean): PersonaSpec {
  const p = study.input.profiles[index];
  const criteria = study.input.criteria.map(normalized);
  const traits = control
    ? []
    : vocabulary.flatMap((label) => {
        const need = p.needs[criteria.indexOf(normalized(label))];
        if (!need || need === "ignore") return [];
        return [label + " (" + needs[need] + ")"];
      });
  // Never send free text to the model. Only exact matches select a built-in
  // context, and the value always comes from the reviewed template.
  const template = control
    ? undefined
    : onboardingStudy.profiles.find(
        (preset) =>
          preset.name === p.name &&
          preset.context === p.context &&
          preset.basis === p.basis,
      );
  const context = [template?.context];
  if (traits.length)
    context.push("Preferências para a agenda. " + traits.join(". ") + ".");
  return {
    id: control ? "Controle genérico" : p.name,
    context:
      context.filter(Boolean).join(" ") ||
      "Usa uma agenda comercial sem outras preferências informadas.",
    basis: "assumption",
  };
}
export function planTrials(
  study?: Study,
  repetitions = 1,
  controls = false,
  target: TrialRun["target"] = "fixture",
) {
  const batchId = randomUUID();
  const guidanceIndex =
    study?.input.criteria.map(normalized).indexOf(normalized(guidance)) ?? -1;
  const runs: TrialRun[] = [];
  for (let repetition = 1; repetition <= repetitions; repetition++)
    for (const [profileIndex, base] of personas.entries())
      for (const variant of ["A", "B"] as const)
        for (const control of controls ? [false, true] : [false]) {
          const offer = study?.input.variants[variant === "A" ? 0 : 1];
          const answer = offer?.answers[guidanceIndex];
          runs.push({
            id: randomUUID(),
            batchId,
            target,
            version: study ? studyAgentVersion : agentVersion,
            ...(study
              ? {
                  studyId: study.id,
                  studyVersion: study.result.version,
                  variantName: offer?.name,
                }
              : {}),
            guided: answer === "yes" || (answer !== "no" && variant === "B"),
            profileIndex,
            repetition,
            control,
            persona: study ? role(study, profileIndex, control) : base,
            tokenLimit: trialTokenLimit,
            instruction,
            task,
            variant,
            status: "ready",
            events: [],
            createdAt: new Date().toISOString(),
            tokens: 0,
          });
        }
  return runs;
}
