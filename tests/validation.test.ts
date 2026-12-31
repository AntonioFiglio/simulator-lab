import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { evaluateStudy, exampleStudy, type Study } from "../packages/studies";
import { makeValidationHandler } from "../apps/web/lib/validation";
import {
  validationCommand,
  type ValidationState,
  type ValidationEvent,
} from "../packages/validation";

const study: Study = {
  id: "00000000-0000-4000-8000-000000000001",
  createdAt: "2026-03-01T00:00:00Z",
  input: exampleStudy,
  result: evaluateStudy(exampleStudy),
};
const signup = { stage: "Cadastro", type: "Instrução ausente" };
const price = { stage: "Plano", type: "Preço" };
const other = { stage: "Plano", type: "Instrução ausente" };
const method = { completed: 9, technical: 0, cost: 1.11, alerts: [signup, price] };
const register = {
  action: "register",
  task: "Criar a primeira reserva",
  versions: "A1 / B2 · runner 1",
  budget: 2,
  balanced: true,
  profiles: method,
  control: { ...method, cost: 1, alerts: [price] },
};
function setup(source = study) {
  const events = new Map<string, ValidationEvent>();
  const handler = makeValidationHandler(
    {
      study: async (workspace, id) =>
        workspace === "one" && id === source.id ? source : undefined,
      read: async () => [...events.values()],
      insert: async (_workspace, id, event) => {
        if (events.has(id)) return false;
        events.set(id, event);
        return true;
      },
    },
    () => 0,
  );
  const call = (body?: unknown, workspace = "one") =>
    handler(
      new NextRequest(
        "http://localhost/api/validation/" + source.id,
        body ? { method: "POST", body: JSON.stringify(body) } : {},
      ),
      workspace,
      [source.id],
    );
  const ok = async (body?: unknown): Promise<ValidationState> => {
    const response = await call(body);
    const data = await response.json();
    assert.equal(response.status, 200, data.error);
    return data;
  };
  return { ok, call, events };
}

test("registration freezes each workspace's protocol, blocks duplicate submissions and blinds collection", async () => {
  const { ok, call, events } = setup();
  assert.equal((await call(undefined, "two")).status, 404);
  const first = await ok(register);
  assert.ok(first.protocol);
  assert.equal(first.report, undefined);
  assert.equal(
    JSON.stringify(first).toLocaleLowerCase("pt-BR").includes("instrução ausente"),
    false,
  );
  assert.deepEqual(first.protocol.criteria, exampleStudy.criteria);
  assert.equal(first.protocol.studyVersion, study.result.version);
  assert.equal(first.protocol.slots.length, 12);
  for (const profile of study.input.profiles) {
    for (const variant of study.input.variants) {
      assert.equal(
        first.protocol.slots.filter((s) => s.profile === profile.name && s.variant === variant.name)
          .length,
        2,
      );
    }
  }
  assert.equal((await call({ ...register, task: "Outra tarefa" })).status, 409);
  assert.equal((await ok()).protocol?.task, register.task);
  assert.equal(events.size, 1);
  const few = setup({
    ...study,
    input: { ...study.input, profiles: study.input.profiles.slice(0, 2) },
  });
  assert.equal((await few.ok()).eligible, false);
  assert.equal((await few.call(register)).status, 400);
});

test("rejects duplicate issues, excessive cost, extra fields and inconsistent run counts", () => {
  for (const replacement of [
    { alerts: [signup, { stage: " cadastro ", type: "Instrução   Ausente" }] },
    { alerts: [signup, price, other, { ...price, type: "Duração" }] },
    { cost: 2.01 },
    { cost: 1.005 },
    { technical: 4 },
    { completed: 0, technical: 12 },
    { email: "a@example.test" },
  ])
    assert.equal(
      validationCommand.safeParse({ ...register, control: { ...method, ...replacement } }).success,
      false,
    );
  assert.equal(validationCommand.safeParse({ ...register, balanced: false }).success, false);
});

test("requires registration and one anonymous session per assigned slot before follow-up", async () => {
  const { ok, call } = setup();
  const raw = {
    action: "observe",
    registrationId: study.id,
    slot: "P01",
    outcome: "blocked",
    issues: [signup],
  };
  assert.equal((await call(raw)).status, 409);
  const registrationId = (await ok(register)).protocol!.registrationId;
  assert.equal((await call(raw)).status, 409);
  const session = { ...raw, registrationId };
  assert.equal((await call({ ...session, slot: "P13" })).status, 400);
  assert.equal((await call({ ...session, slot: "P02" })).status, 409);
  assert.equal((await call({ ...session, outcome: "technical" })).status, 400);
  assert.equal((await call({ ...session, issues: [] })).status, 400);
  assert.equal((await call({ ...session, participantName: "Teste" })).status, 400);
  const race = await Promise.all([call(session), call(session)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await ok()).observations.length, 1);
  assert.equal(
    (await call({ action: "followup", registrationId, decisions: [], operations: 0, sale: 0 }))
      .status,
    409,
  );
});

test("matches only normalized stage and type, counts distinct omissions, tracks costs and adopted changes", async () => {
  const { ok, call } = setup();
  const { registrationId, slots } = (await ok(register)).protocol!;
  for (const { id } of slots) {
    const issues = id === "P01" ? [{ ...signup, stage: " CADASTRO " }, price, other] : [signup];
    await ok({ action: "observe", registrationId, slot: id, outcome: "completed", issues });
  }
  const { report } = await ok();
  assert.ok(report?.comparable);
  assert.equal(report.humanIssues.length, 3);
  assert.equal(report.byVariant.length, 2);
  for (const variant of report.byVariant) {
    assert.equal(variant.valid, 6);
    assert.equal(variant.completed, 6);
    assert.equal(variant.technical, 0);
    assert.equal(variant.issues.find(i=>i.issue.stage==="cadastro")?.count, 6);
  }
  assert.equal(report.byVariant.reduce((n,v) => n + (v.issues.find(i=>i.issue.type==="preço")?.count ?? 0), 0), 1);
  assert.equal(report.profiles.confirmed.length, 2);
  assert.equal(report.control.confirmed.length, 1);
  assert.equal(report.profiles.omitted.length, 1);
  assert.equal(report.profiles.costPerFinding, 0.56);
  assert.equal(report.profiles.unconfirmed.length, 0);
  assert.equal(report.control.omitted.length, 2);
  const followup = {
    action: "followup",
    registrationId,
    decisions: [
      { issue: signup, status: "resolved" },
      { issue: price, status: "declined" },
    ],
    operations: 2.89,
    sale: 10,
  };
  assert.equal(
    (await call({ ...followup, decisions: [{ issue: other, status: "resolved" }] })).status,
    400,
  );
  const after = await ok(followup);
  assert.equal(after.report?.directCost, 5);
  assert.equal(after.report?.marginPercent, 50);
  assert.equal(after.report?.adopted, 1);
  assert.equal(after.report?.retested, 1);
  assert.equal((await call(followup)).status, 409);
});

test("technical failures are never human findings, and unknown costs or zero denominators remain missing", async () => {
  const { ok } = setup();
  const { registrationId, slots } = (await ok({ ...register, control: { ...method, cost: null } }))
    .protocol!;
  for (const { id } of slots)
    await ok({
      action: "observe",
      registrationId,
      slot: id,
      outcome: id === "P01" ? "technical" : "completed",
      issues: [],
    });
  const { report } = await ok({
    action: "followup",
    registrationId,
    decisions: [],
    operations: null,
    sale: 0,
  });
  assert.equal(report?.comparable, false);
  assert.equal(report?.humanSessions, 11);
  assert.equal(report?.byVariant.find(v=>v.technical===1)?.valid, 5);
  assert.equal(report?.humanIssues.length, 0);
  assert.equal(report?.profiles.costPerFinding, null);
  assert.equal(report?.directCost, null);
  assert.equal(report?.marginPercent, null);
});
