import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBrowserTrial, runAgentBatch } from "../services/agents/run";
import { removeTrialArtifacts } from "../services/agents/api";
import {
  isTrialInterruption,
  type AgentAction,
  type FixtureState,
} from "../packages/agent-runtime";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { randomUUID, randomBytes } from "node:crypto";
import {
  createAgentHandler,
  createAgentAccess,
  trialActive,
} from "../services/agents/api";
import {
  evaluateStudy,
  exampleStudy,
  onboardingStudy,
} from "../packages/studies";
import type { TrialRun } from "../packages/agent-runtime";

function lab(t: TestContext) {
  const records = new Map<string, unknown>();
  const db = {
    async get<T>(w: string, k: string, id: string) {
      return structuredClone(records.get([w, k, id].join(":"))) as
        T | undefined;
    },
    async put(w: string, k: string, id: string, value: unknown) {
      records.set([w, k, id].join(":"), structuredClone(value));
    },
    async insertBatch(w: string, k: string, items: { id: string }[]) {
      for (const item of items) await db.put(w, k, item.id, item);
    },
    async list<T>(w: string, k: string) {
      return [...records]
        .filter(([key]) => key.startsWith(w + ":" + k + ":"))
        .map(([, v]) => structuredClone(v) as T);
    },
  };
  const ws = randomBytes(32).toString("hex");
  const studyId = randomUUID();
  const handler = createAgentHandler(db);
  const worker = createAgentAccess(db);
  const input = structuredClone(exampleStudy);
  input.profiles[0].context = "NUNCA ENVIAR";
  input.profiles[0].source = "NUNCA ENVIAR";
  input.profiles[0].name = "NUNCA ENVIAR";
  const study = { id: studyId, input, result: evaluateStudy(input) };
  void db.put(ws, "study", studyId, study);
  const env = { ...process.env };
  process.env.SIMULA_AGENT_MODE = "true";
  delete process.env.SIMULA_PARTNER_MODE;
  delete process.env.SIMULA_AGENT_STUDY_TOKEN_LIMIT;
  delete process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION;
  delete process.env.SIMULA_AGENT_STUDY_LIMIT_BRL;
  delete process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL;
  t.after(() => {
    process.env = env;
  });
  async function request(path = "", body?: unknown, token?: string) {
    const req = new NextRequest("http://localhost/api/agents/" + path, {
      method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: token ? { Authorization: "Bearer " + token } : {},
    });
    const parts = path ? path.split("/") : [];
    const response = await (token
      ? worker(req, parts)
      : handler(req, ws, parts));
    return { status: response.status, data: await response.json() };
  }
  return { ws, db, studyId, study, request };
}
test("a failed batch does not leave a partial study and can be retried", async (t) => {
  const { db, studyId, request } = lab(t);
  const insert = db.insertBatch;
  db.insertBatch = async () => {
    throw Error("batch unavailable");
  };
  await assert.rejects(request("batch", { studyId }), /batch unavailable/);
  assert.equal((await request()).data.runs.length, 0);
  db.insertBatch = insert;
  assert.equal((await request("batch", { studyId })).data.runs.length, 12);
});

test("study plan pairs 12 trials with 12 generic controls and records guidance without leaking free text to the executor", async (t) => {
  const { studyId, request } = lab(t);
  const { status, data } = await request("batch", { studyId, controls: true });
  assert.equal(status, 200);
  const runs: TrialRun[] = data.runs;
  assert.equal(runs.length, 24);
  assert.equal(
    new Set(
      runs.map((r) =>
        [r.profileIndex, r.variant, r.repetition, r.control].join(":"),
      ),
    ).size,
    24,
  );
  assert.equal(new Set(runs.map((r) => r.batchId)).size, 1);
  assert.equal(
    new Set(runs.filter((r) => r.control).map((r) => r.persona.context)).size,
    1,
  );
  assert.equal(
    new Set(runs.filter((r) => !r.control).map((r) => r.persona.context)).size,
    3,
  );
  for (const r of runs) {
    assert.equal(r.guided, r.variant === "A");
    assert.equal(r.studyId, studyId);
    assert.equal(r.target, "fixture");
    assert.equal(r.tokenLimit, 12000);
    assert.ok(r.instruction);
    assert.ok(!r.persona.context.includes("NUNCA ENVIAR"));
  }
  const info = await request();
  assert.equal(info.data.studyTokenLimit, 288000);
  assert.equal(info.data.partnerEnabled, false);
  assert.equal((await request("batch", { studyId })).status, 409);
});
test("batch rejects unknown goals, targets, revisions, study shape and excessive budgets before writing", async (t) => {
  const { db, ws, study, studyId, request } = lab(t);
  for (const body of [
    { task: "pay" },
    { target: "partner" },
    { studyId, url: "https://example.org" },
    { studyId, repetitions: 3 },
    { studyId: "bad" },
    { controls: true },
  ])
    assert.equal((await request("batch", body)).status, 400);
  assert.equal((await request("batch", { studyId: randomUUID() })).status, 404);
  assert.equal(
    (await request("batch", { studyId, target: "partner" })).status,
    403,
  );
  await db.put(ws, "study", studyId, { ...study, result: { version: "old" } });
  assert.equal((await request("batch", { studyId })).status, 409);
  await db.put(ws, "study", studyId, {
    ...study,
    input: { ...study.input, profiles: [study.input.profiles[0]] },
  });
  assert.equal((await request("batch", { studyId })).status, 400);
  await db.put(ws, "study", studyId, study);
  process.env.SIMULA_AGENT_STUDY_TOKEN_LIMIT = "143999";
  assert.equal((await request("batch", { studyId })).status, 409);
  assert.equal((await request()).data.runs.length, 0);
  const batch = await request("batch", { studyId, repetitions: 1 });
  assert.equal(batch.data.runs.length, 6);
  for (const run of batch.data.runs) {
    await request(run.id + "/claim", {});
    await request(run.id + "/result", {
      outcome: "executor_error",
      model: "local",
      durationMs: 1,
    });
  }
  assert.equal(
    (await request("batch", { studyId, repetitions: 1 })).status,
    409,
  );
});
test("access is revocable, workspace and batch bound, short-lived and confined to execution", async (t) => {
  const { db, ws, studyId, request } = lab(t);
  assert.equal((await request("access", {})).status, 409);
  const {
    data: { runs },
  } = await request("batch", { studyId });
  const id = runs[0].id;
  await db.put(ws, "agent_trial", "old", {
    ...runs[0],
    id: "old",
    batchId: "other",
    status: "completed",
  });
  const first = await request("access", {});
  assert.equal(first.status, 200);
  const { token, expiresAt } = first.data;
  assert.ok(Date.parse(expiresAt) > Date.now());
  assert.ok(
    !JSON.stringify(await db.list(ws, "agent_access")).includes(
      token.split(".").at(-1),
    ),
  );
  const current = await request("", undefined, token);
  assert.equal(current.data.runs.length, 12);
  assert.ok(!JSON.stringify(current.data).includes("NUNCA ENVIAR"));
  for (const path of ["access", "batch", id + "/cancel"])
    assert.equal((await request(path, {}, token)).status, 403);
  assert.equal((await request("old", undefined, token)).status, 404);
  assert.equal((await request(id, undefined, token)).data.run.id, id);
  assert.equal((await request(id + "/claim", {}, token)).status, 200);
  const second = (await request("access", {})).data.token;
  assert.equal((await request("", undefined, token)).status, 401);
  assert.equal((await request("", undefined, "invalid")).status, 401);
  assert.equal((await request("", undefined, second)).status, 200);
  const saved = await db.get<Record<string, string>>(
    ws,
    "agent_access",
    "current",
  );
  await db.put(ws, "agent_access", "current", {
    ...saved,
    expiresAt: new Date(0).toISOString(),
  });
  assert.equal((await request("", undefined, second)).status, 401);
});
test("server replays study results, rejects fabricated success, late cancellation and duplicate finalization", async (t) => {
  const { request, studyId } = lab(t);
  const {
    data: { runs },
  } = await request("batch", { studyId });
  const id = runs[0].id;
  const state = {
    service: "Consulta",
    duration: 30,
    availability: "09:00",
    bookings: [
      { id: "reservation", customer: "Cliente fictício", time: "09:00" },
    ],
  };
  const payload = { state, outcome: "finished", model: "test", durationMs: 1 };
  await request(id + "/claim", {});
  const result = await request(id + "/result", payload);
  assert.equal(result.status, 200);
  assert.equal(result.data.run.evaluation.success, false);
  assert.equal((await request(id + "/cancel", {})).status, 409);
  assert.equal((await request(id + "/result", payload)).status, 409);
  const other = runs[1].id;
  await request(other + "/claim", {});
  const cancel = await request(other + "/cancel", {});
  assert.equal(trialActive(cancel.data.run), true);
  assert.equal(
    trialActive({ ...cancel.data.run, claimedAt: new Date(0).toISOString() }),
    false,
  );
  const done = await request(other + "/result", payload);
  assert.equal(trialActive(done.data.run), false);
  assert.equal(done.data.run.outcome, "cancelled");
  assert.equal((await request(other + "/result", payload)).status, 409);
});

const actions: AgentAction[] = [
  { type: "fill", label: "Serviço", value: "Consulta" },
  { type: "fill", label: "Duração", value: "30" },
  { type: "click", label: "Salvar serviço" },
  { type: "fill", label: "Horário disponível", value: "09:00" },
  { type: "click", label: "Salvar disponibilidade" },
  { type: "fill", label: "Cliente", value: "Cliente fictício" },
  { type: "fill", label: "Horário da reserva", value: "09:00" },
  { type: "click", label: "Confirmar reserva" },
  { type: "click", label: "Confirmar reserva" },
  { type: "finish" },
];

test("partner sandbox mirrors only synthetic data once per operation and reads final state independently", async (t) => {
  const { studyId, request } = lab(t);
  const token = randomBytes(20).toString("hex");
  const received: {
    url: string;
    body: string;
    header: string | undefined;
    method: string | undefined;
    key: string | string[] | undefined;
  }[] = [];
  const state: FixtureState = {
    service: "Consulta",
    duration: 30,
    availability: "09:00",
    bookings: [{ id: "test", customer: "Cliente fictício", time: "09:00" }],
  };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = req.url ?? "";
    received.push({
      url,
      body,
      header: req.headers.authorization,
      key: req.headers["idempotency-key"],
      method: req.method,
    });
    const [, , , id, variant] = url.split("/");
    if (req.method === "GET") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ sandbox: true, id, variant, state }));
    } else {
      res.statusCode = 204;
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  Object.assign(process.env, {
    SIMULA_PARTNER_MODE: "true",
    SIMULA_PARTNER_TOKEN: token,
    SIMULA_PARTNER_PORT: "http://not-an-address",
  });
  assert.equal(
    (await request("batch", { studyId, target: "partner" })).status,
    403,
  );
  process.env.SIMULA_PARTNER_PORT = String(address.port);
  const {
    data: { runs },
  } = await request("batch", { studyId, target: "partner" });
  for (const [i, run] of runs.slice(0, 2).entries()) {
    const id = run.id;
    assert.equal((await request(id + "/claim", {})).status, 200);
    const event = {
      step: 1,
      action: { type: "fill", label: "Cliente", value: "real" },
      observation: "fixture",
      result: "ok",
      tokens: 1,
    };
    assert.equal((await request(id + "/event", event)).status, 400);
    for (const [j, action] of actions.entries()) {
      assert.equal(
        (await request(id + "/event", { ...event, action, step: j + 1 }))
          .status,
        200,
      );
    }
    const fake = { ...state };
    if (i === 1) state.bookings = [];
    const result = await request(id + "/result", {
      outcome: "finished",
      state: fake,
      model: "controlled",
      durationMs: 1,
    });
    assert.equal(result.data.run.evaluation.success, i === 0);
    assert.equal(result.data.run.evaluation.checks.partner, i === 0);
    assert.equal(received.length, (i + 1) * 4);
    assert.deepEqual(
      received.slice(-4).map((r) => r.url),
      ["service", "availability", "booking", "state"].map(
        (command) =>
          "/sandbox/booking-v1/" + id + "/" + run.variant + "/" + command,
      ),
    );
    assert.ok(!JSON.stringify(result.data).includes(token));
  }
  assert.equal(received.filter((r) => r.method === "PUT").length, 6);
  assert.equal(
    new Set(received.filter((r) => r.method === "PUT").map((r) => r.key)).size,
    6,
  );
  assert.ok(
    received.every(
      (r) => r.header === "Bearer " + token && !r.body.includes("NUNCA ENVIAR"),
    ),
  );
});
test("scoped executor honors guidance, separates evidence, refuses off-task actions and cleans one trial", async (t) => {
  const { studyId, request } = lab(t);
  const dir = await mkdtemp(join(tmpdir(), "simula-private-"));
  process.env.SIMULA_AGENT_ARTIFACTS_DIR = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  const {
    data: { runs },
  } = await request("batch", { studyId, repetitions: 1 });
  const { token } = (await request("access", {})).data;
  for (const [i, run] of runs.slice(0, 2).entries()) {
    const id = run.id;
    const claimed = await request(id + "/claim", {}, token);
    let step = 0;
    const observations: string[] = [];
    const result = await runBrowserTrial(
      claimed.data.run,
      async (obs) => {
        observations.push(obs);
        return { action: actions[step++], tokens: 1 };
      },
      async () => true,
      async (event) => {
        const r = await request(id + "/event", event, token);
        if (r.status !== 200) throw Error("evento inválido");
      },
      dir,
    );
    assert.ok(observations[0]?.includes("Etapas") === (i === 0));
    assert.equal(result.outcome, "finished");
    assert.equal(result.evaluation.success, true);
    const saved = await request(
      id + "/result",
      {
        outcome: result.outcome,
        state: result.state,
        model: "controlled",
        durationMs: result.durationMs,
      },
      token,
    );
    assert.equal(saved.data.run.evaluation.success, true);
    const file = join(dir, id, id + "-1.png");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  let called = false;
  const offTask = await runBrowserTrial(
    { ...runs[2], task: { id: "pay", goal: "real payment" } },
    async () => {
      called = true;
      return { action: { type: "finish" }, tokens: 1 };
    },
    async () => true,
    async () => {},
    dir,
  );
  assert.equal(called, false);
  assert.equal(offTask.outcome, "executor_error");
  const outside = await runBrowserTrial(
    runs[2],
    async () => ({
      action: { type: "fill", label: "Cliente", value: "real customer" },
      tokens: 1,
    }),
    async () => true,
    async () => {},
    dir,
  );
  assert.equal(outside.outcome, "executor_error");
  const oldPath = join(dir, runs[0].id + "-1.png");
  await writeFile(oldPath, "legacy");
  await removeTrialArtifacts([runs[0], { id: ".." }]);
  await assert.rejects(stat(join(dir, runs[0].id)));
  await assert.rejects(stat(oldPath));
  assert.ok((await stat(join(dir, runs[1].id))).isDirectory());
});

test("on restart claimed trials cannot be replayed, remaining trials keep their versions and the grant stays batch-bound", async (t) => {
  const { request, ws, db, studyId } = lab(t);
  const {
    data: { runs },
  } = await request("batch", { studyId, repetitions: 1 });
  const { token } = (await request("access", {})).data;
  const [one, other] = runs;
  assert.equal((await request(one.id + "/claim", {}, token)).status, 200);
  const restarted = createAgentAccess(db);
  const post = async (path: string[], body: unknown) =>
    restarted(
      new NextRequest("http://localhost/api/agents", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify(body),
      }),
      path,
    );
  assert.equal((await post([one.id, "claim"], {})).status, 409);
  await db.put(ws, "agent_trial", other.id, { ...other, version: "obsolete" });
  assert.equal((await post([other.id, "claim"], {})).status, 409);
  const event = {
    step: 1,
    action: actions[0],
    observation: "Agenda",
    result: "ok",
    tokens: 12000,
  };
  assert.equal(
    (
      await post([one.id, "event"], {
        ...event,
        screenshot: other.id + "-1.png",
      })
    ).status,
    409,
  );
  assert.equal((await post([one.id, "event"], event)).status, 200);
  assert.equal(
    (await post([one.id, "event"], { ...event, step: 2 })).status,
    409,
  );
  assert.equal(
    (
      await post([one.id, "result"], {
        outcome: "token_limit",
        model: "test",
        durationMs: 1,
      })
    ).status,
    200,
  );
  for (const run of runs.slice(1)) await request(run.id + "/cancel", {});
  const {
    data: { runs: fresh },
  } = await request("batch", { studyId });
  assert.equal((await request(fresh[0].id + "/claim", {}, token)).status, 404);
});

test("onboarding uses three reviewed personas, while controls and free-text edits disclose no study details", async (t) => {
  const { ws, db, request, studyId } = lab(t);
  const input = structuredClone(onboardingStudy);
  await db.put(ws, "study", studyId, {
    id: studyId,
    input,
    result: evaluateStudy(input),
  });
  const {
    data: { runs },
  } = await request("batch", { studyId, repetitions: 1, controls: true });
  const { token } = (await request("access", {})).data;
  const current: TrialRun[] = (await request("", undefined, token)).data.runs;
  const profiles = current.filter((r) => !r.control);
  const generic = current.find((r) => r.control)!.persona.context;
  assert.equal(new Set(profiles.map((r) => r.persona.context)).size, 3);
  assert.ok(profiles.every((r) => r.persona.context !== generic));
  assert.ok(
    current
      .filter((r) => r.control)
      .every((r) => r.persona.context === generic),
  );
  for (const run of runs) await request(run.id + "/cancel", {});
  input.profiles[1].context += " PRIVADO";
  input.profiles[1].source = "PRIVADO";
  input.variants[1].name = "PRIVADO";
  await db.put(ws, "study", studyId, {
    id: studyId,
    input,
    result: evaluateStudy(input),
  });
  await request("batch", { studyId, repetitions: 1 });
  const second = (await request("access", {})).data.token;
  const updated: TrialRun[] = (await request("", undefined, second)).data.runs;
  assert.equal(updated.length, 6);
  assert.equal(
    updated.find((r) => r.profileIndex === 1)!.persona.context,
    generic,
  );
  assert.ok(!JSON.stringify(updated).includes("PRIVADO"));
});

test("monetary limits are opt-in, fail closed on invalid configuration and leave all runs untouched", async (t) => {
  const { request, studyId } = lab(t);
  const unconfigured = (await request()).data.budget;
  assert.equal(unconfigured.blocked, false);
  assert.equal(unconfigured.runReserveBRL, null);
  process.env.SIMULA_AGENT_STUDY_LIMIT_BRL = "6.00";
  assert.equal((await request("batch", { studyId })).status, 409);
  for (const invalid of [
    "",
    " ",
    "0",
    "-3",
    "0.0000001",
    "1,99",
    "1e3",
    "Infinity",
    "NaN",
    "12.34x",
  ]) {
    process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION = invalid;
    assert.equal((await request()).data.budget.blocked, true);
    assert.equal((await request("batch", { studyId })).status, 409);
  }
  process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION = "0.000001";
  process.env.SIMULA_AGENT_STUDY_LIMIT_BRL = "0.123";
  assert.equal((await request("batch", { studyId })).status, 409);
  process.env.SIMULA_AGENT_STUDY_LIMIT_BRL = "0.11";
  assert.equal((await request()).data.budget.runReserveBRL, 0.01);
  assert.equal((await request("batch", { studyId })).status, 409);
  assert.equal((await request()).data.runs.length, 0);
  process.env.SIMULA_AGENT_STUDY_LIMIT_BRL = "0.12";
  assert.equal((await request("batch", { studyId })).status, 200);
});
test("study and workspace limits round conservatively and accumulate independently across controls, studies and legacy runs", async (t) => {
  const { request, study, studyId, db, ws } = lab(t);
  process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION = "10.000001";
  process.env.SIMULA_AGENT_STUDY_LIMIT_BRL = "0.78";
  process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL = "1.56";
  const other = randomUUID();
  await db.put(ws, "study", other, { ...study, id: other });
  assert.equal(
    (await request("batch", { studyId, repetitions: 1, controls: true }))
      .status,
    409,
  );
  const {
    data: { runs },
  } = await request("batch", { studyId, repetitions: 1 });
  assert.equal(runs.length, 6);
  for (const run of runs) {
    assert.equal((await request(run.id + "/claim", {})).status, 200);
    await request(run.id + "/result", {
      outcome: "executor_error",
      durationMs: 1,
      model: "test",
    });
  }
  assert.equal((await request()).data.budget.workspaceReservedBRL, 0.78);
  assert.equal(
    (await request("batch", { studyId, repetitions: 1 })).status,
    409,
  );
  const second = (await request("batch", { studyId: other, repetitions: 1 }))
    .data.runs;
  assert.equal(second.length, 6);
  for (const run of second) {
    await request(run.id + "/claim", {});
    await request(run.id + "/result", {
      outcome: "cancelled",
      durationMs: 1,
      model: "test",
    });
  }
  process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION = "1";
  assert.equal((await request()).data.budget.workspaceReservedBRL, 1.56);
  assert.deepEqual((await request()).data.budget.studyReservedBRL, {
    [studyId]: 0.78,
    [other]: 0.78,
  });
  assert.equal((await request("batch", {})).status, 409);
  process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL = "1.68";
  assert.equal((await request("batch", {})).status, 200);
});
test("recheck the reservation before claim and model calls, allow cancellation and do not expose other budgets in worker grants", async (t) => {
  const { request } = lab(t);
  process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION = "10";
  process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL = "0.72";
  const {
    data: { runs },
  } = await request("batch", {});
  const id = runs[0].id;
  const { token } = (await request("access", {})).data;
  assert.equal((await request("", undefined, token)).data.budget, undefined);
  process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL = "0.11";
  assert.equal((await request(id + "/claim", {}, token)).status, 409);
  assert.equal((await request(id)).data.run.status, "ready");
  process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL = "0.12";
  assert.equal((await request(id + "/claim", {}, token)).status, 200);
  assert.equal((await request(id, undefined, token)).data.budgetAllowed, true);
  process.env.SIMULA_AGENT_WORKSPACE_LIMIT_BRL = "0";
  assert.equal((await request(id, undefined, token)).data.budgetAllowed, false);
  assert.equal((await request(runs[1].id + "/claim", {}, token)).status, 409);
  delete process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION;
  assert.equal((await request(id, undefined, token)).data.budgetAllowed, false);
  assert.equal((await request(id + "/cancel", {})).status, 200);
  assert.equal(
    (
      await request(
        id + "/result",
        { outcome: "cancelled", durationMs: 1, model: "test" },
        token,
      )
    ).status,
    200,
  );
});

test("the real runner stops before the provider when financial authorization changes after a claim", async (t) => {
  const { request } = lab(t);
  Object.assign(process.env, {
    SIMULA_AGENT_MAX_BRL_PER_MILLION: "10",
    SIMULA_AGENT_WORKSPACE_LIMIT_BRL: "0.72",
    SIMULA_BASE_URL: "http://127.0.0.1:3007",
    OFFER_AI_URL: "https://provider.invalid",
    OFFER_AI_MODEL: "test-model",
    OFFER_AI_KEY: "test",
  });
  const {
    data: { runs },
  } = await request("batch", {});
  const { token } = (await request("access", {})).data;
  process.env.SIMULA_AGENT_TOKEN = token;
  for (const run of runs.slice(1)) await request(run.id + "/cancel", {});
  let unexpectedCalls = 0;
  const base = "http://127.0.0.1:3007/api/agents";
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    if (!url.startsWith(base)) {
      unexpectedCalls++;
      throw Error("No network in this test");
    }
    const path = url.slice(base.length + 1);
    const response = await request(
      path,
      opts.body ? JSON.parse(String(opts.body)) : undefined,
      token,
    );
    if (path.endsWith("/claim"))
      delete process.env.SIMULA_AGENT_MAX_BRL_PER_MILLION;
    return Response.json(response.data, { status: response.status });
  });
  await runAgentBatch();
  const {
    data: { run },
  } = await request(runs[0].id);
  assert.equal(run.outcome, "token_limit");
  assert.match(run.error, /financeira/);
  assert.equal(run.tokens, 0);
  assert.equal(unexpectedCalls, 0);
});

test("missing provider key cannot reserve any trial budget", async (t) => {
  lab(t);
  Object.assign(process.env, {
    SIMULA_AGENT_TOKEN: "test",
    SIMULA_BASE_URL: "http://127.0.0.1:3007",
    OFFER_AI_URL: "https://provider.invalid",
    OFFER_AI_MODEL: "test-model",
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected call");
  });
  delete process.env.OFFER_AI_KEY;
  await assert.rejects(runAgentBatch(), /OFFER_AI_KEY/);
  process.env.OFFER_AI_KEY = "  ";
  await assert.rejects(runAgentBatch(), /OFFER_AI_KEY/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("booking contrast must be explicit in the study before creating a trial", async (t) => {
  const { studyId, db, ws, study, request } = lab(t);
  for (const [label, a, b] of [
    ["Preço", "yes", "no"],
    ["Orientação inicial", "no", "no"],
    ["Orientação inicial", "yes", "yes"],
    ["Orientação inicial", "unknown", "yes"],
    ["Orientação inicial", "no", "unknown"],
  ] as const) {
    const input = structuredClone(onboardingStudy);
    input.criteria[0] = label;
    input.variants[0].answers[0] = a;
    input.variants[1].answers[0] = b;
    await db.put(ws, "study", studyId, {
      ...study,
      input,
      result: evaluateStudy(input),
    });
    assert.equal((await request("batch", { studyId })).status, 400);
    assert.equal((await request()).data.runs.length, 0);
  }
  assert.equal((await request("batch", {})).data.runs.length, 6);
});

test("budget and action limits are inconclusive interruptions, never completed trials", async (t) => {
  const { studyId, request } = lab(t);
  const {
    data: { runs },
  } = await request("batch", { studyId });
  for (const [i, outcome] of ["action_limit", "token_limit"].entries()) {
    const path = runs[i].id;
    await request(path + "/claim", {});
    const {
      data: { run },
    } = await request(path + "/result", {
      outcome,
      durationMs: 100,
      model: "local",
    });
    assert.equal(run.status, "failed");
    assert.equal(isTrialInterruption({ ...run, status: "completed" }), true);
    assert.equal(run.evaluation.success, false);
  }
});
