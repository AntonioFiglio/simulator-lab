import { z } from "zod";
import type { Study } from "../studies";
import { normalized } from "../studies/schema";
import { cents, fromCents } from "../financial-engine/money";

const code = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{M}\d _./-]+$/u, "Use um código curto por etapa e tipo.")
  .transform(normalized);
const issue = z.object({ stage: code, type: code }).strict();
export type Issue = z.infer<typeof issue>;
export const issueKey = (i: Issue) => i.stage + " | " + i.type;
const distinct = (entries: Issue[]) => new Set(entries.map(issueKey)).size === entries.length;
const amount = z
  .number()
  .min(0)
  .max(1e9)
  .refine((n) => fromCents(cents(n)) === n);
const count = z.number().int().min(0).max(12);
const method = z
  .object({
    completed: count,
    technical: count,
    cost: amount.nullable(),
    alerts: z.array(issue).max(3).refine(distinct),
  })
  .strict()
  .refine((m) => m.completed + m.technical <= 12 && (m.technical < 12 || !m.alerts.length));
const register = z
  .object({
    action: z.literal("register"),
    task: z.string().trim().min(3).max(300),
    versions: z.string().trim().min(1).max(180),
    budget: amount,
    balanced: z.literal(true),
    profiles: method,
    control: method,
  })
  .strict()
  .refine((r) => [r.profiles, r.control].every((m) => m.cost === null || m.cost <= r.budget));

export const outcomes = {
  completed: "Conclusão verificada",
  blocked: "Dificuldade impediu a conclusão",
  technical: "Falha técnica",
} as const;
const registrationId = z.string().uuid();
const observe = z
  .object({
    action: z.literal("observe"),
    registrationId,
    slot: z.string().regex(/^P(0[1-9]|1[0-2])$/),
    outcome: z.enum(Object.keys(outcomes) as (keyof typeof outcomes)[]),
    issues: z.array(issue).max(10).refine(distinct),
  })
  .strict()
  .refine((o) =>
    o.outcome === "technical" ? !o.issues.length : o.outcome === "completed" || !!o.issues.length,
  );

export const actions = {
  declined: "Mudança não adotada",
  adopted: "Adotada, aguarda reteste",
  resolved: "Reteste sem a dificuldade",
  repeated: "Dificuldade persistiu no reteste",
} as const;
const followup = z
  .object({
    action: z.literal("followup"),
    registrationId,
    decisions: z
      .array(
        z
          .object({ issue, status: z.enum(Object.keys(actions) as (keyof typeof actions)[]), reason:z.string().trim().max(300).optional() })
          .strict(),
      )
      .max(6)
      .refine((entries) => distinct(entries.map((d) => d.issue))),
    operations: amount.nullable(),
    sale: amount.nullable(),
    repeat: z.enum(["unknown","declined","requested","repurchased"]).optional(),
  })
  .strict();
export const validationCommand = z.discriminatedUnion("action", [register, observe, followup]);

type Slot = { id: string; profile: string; variant: string };
type Protocol = z.infer<typeof register> & {
  studyId: string;
  registrationId: string;
  savedAt: string;
  version: string;
  question: string;
  criteria: string[];
  studyVersion: string;
  slots: Slot[];
};
type Observation = z.infer<typeof observe> & { savedAt: string };
type Followup = z.infer<typeof followup> & { savedAt: string };
export type ValidationEvent = Protocol | Observation | Followup;

export function eligible(study: Study) {
  return study.input.profiles.length === 3 && study.input.variants.length === 2;
}

// Assign the next anonymous slot in each segment before collecting outcomes.
export function enroll(study: Study, draw: (max: number) => number) {
  const slots: Slot[] = [];
  for (const profile of study.input.profiles) {
    const variants = study.input.variants.flatMap((v) => [v.name, v.name]);
    while (variants.length) {
      const [variant] = variants.splice(draw(variants.length), 1);
      slots.push({
        id: "P" + String(slots.length + 1).padStart(2, "0"),
        profile: profile.name,
        variant,
      });
    }
  }
  return slots;
}

function compare(m: z.infer<typeof method>, human: Issue[]) {
  const has = (list: Issue[], key: Issue) => list.some((i) => issueKey(i) === issueKey(key));
  const confirmed = m.alerts.filter((i) => has(human, i));
  const n = BigInt(confirmed.length);
  return {
    ...m,
    confirmed,
    unconfirmed: m.alerts.filter((i) => !has(human, i)),
    omitted: human.filter((i) => !has(m.alerts, i)),
    costPerFinding: m.cost === null || !n ? null : fromCents((cents(m.cost) + n / 2n) / n),
  };
}

function summarize(p: Protocol, obs: Observation[], followup?: Followup) {
  const sessions = obs.filter((o) => o.outcome !== "technical");
  const unique = (list: Issue[]) => [...new Map(list.map((i) => [issueKey(i), i])).values()];
  const humanIssues = unique(sessions.flatMap((o) => o.issues));
  const byVariant = [...new Set(p.slots.map(s => s.variant))].map(variant => {
    const slots = p.slots.filter(s => s.variant === variant);
    const valid = sessions.filter(o => slots.some(s => s.id === o.slot));
    const issues = unique(valid.flatMap(o => o.issues)).map(issue => ({
      issue,
      count: valid.filter(o => o.issues.some(i => issueKey(i) === issueKey(issue))).length,
    })).sort((a,b) => b.count - a.count || issueKey(a.issue).localeCompare(issueKey(b.issue), "pt-BR"));
    return {
      variant, valid: valid.length, technical: slots.length - valid.length,
      completed: valid.filter(o => o.outcome === "completed").length,
      blocked: valid.filter(o => o.outcome === "blocked").length,
      issues,
    };
  });
  const profiles = compare(p.profiles, humanIssues);
  const control = compare(p.control, humanIssues);
  const directCost =
    profiles.cost === null || control.cost === null || followup?.operations == null
      ? null
      : fromCents(cents(profiles.cost) + cents(control.cost) + cents(followup.operations));
  const sale = followup?.sale;
  return {
    humanSessions: sessions.length,
    byVariant,
    humanIssues,
    profiles,
    control,
    comparable:
      sessions.length === 12 &&
      [profiles, control].every((m) => m.technical === 0 && m.cost !== null),
    confirmed: unique([...profiles.confirmed, ...control.confirmed]),
    adopted: followup?.decisions.filter((d) => d.status !== "declined").length ?? null,
    retested:
      followup?.decisions.filter((d) => ["resolved", "repeated"].includes(d.status)).length ?? null,
    directCost,
    marginPercent:
      !sale || directCost === null
        ? null
        : Math.round((Number(cents(sale) - cents(directCost)) * 10000) / Number(cents(sale))) / 100,
  };
}

export function nextSlots(slots: Slot[], observations: Observation[]) {
  const pending = slots.filter((s) => !observations.some((o) => o.slot === s.id));
  return pending.filter(
    (slot, index) => pending.findIndex((s) => s.profile === slot.profile) === index,
  );
}

export function validationState(study: Study, events: ValidationEvent[]) {
  const p = events.find((e) => e.action === "register");
  const observations = events
    .filter((e) => e.action === "observe")
    .sort((a, b) => a.slot.localeCompare(b.slot));
  const followup = events.find((e) => e.action === "followup");
  const report = p && observations.length === 12 ? summarize(p, observations, followup) : undefined;
  // The client must not receive the predictions before human coding is locked.
  const blind = ({ cost, completed, technical }: Protocol["profiles"]) => ({
    cost,
    completed,
    technical,
  });
  return {
    eligible: eligible(study),
    observations,
    followup,
    report,
    protocol: p && { ...p, profiles: blind(p.profiles), control: blind(p.control) },
  };
}
export type ValidationState = ReturnType<typeof validationState>;
