import { chromium } from "playwright";
import { insertBatch, list, put, remove } from "../apps/web/lib/db";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { access } from "node:fs/promises";
import assert from "node:assert/strict";
import { runBrowserTrial } from "../services/agents/run";
import { onboardingStudy } from "../packages/studies";
import type { TrialRun, AgentAction } from "../packages/agent-runtime";
const base = "http://127.0.0.1:3007";
const actions: AgentAction[] = [
  { type: "fill", label: "Serviço", value: "Consulta" },
  { type: "fill", label: "Duração", value: "30" },
  { type: "click", label: "Salvar serviço" },
  { type: "fill", label: "Horário disponível", value: "09:00" },
  { type: "click", label: "Salvar disponibilidade" },
  { type: "fill", label: "Cliente", value: "Cliente fictício" },
  { type: "fill", label: "Horário da reserva", value: "09:00" },
  { type: "click", label: "Confirmar reserva" },
  { type: "finish" },
];
async function main() {
  assert.equal(process.env.SUPABASE_URL, "http://127.0.0.1:57451");
  const w = randomBytes(32).toString("hex");
  try {
    await put(w, "workspace", "info", { name: "Atomic trials" });
    await put(w, "agent_trial", "saved", { id: "saved", tokens: 100 });
    await assert.rejects(
      insertBatch(w, "agent_trial", [{ id: "first" }, { id: "saved" }]),
    );
    assert.deepEqual(await list(w, "agent_trial"), [
      { id: "saved", tokens: 100 },
    ]);
  } finally {
    await remove(w);
  }
  const dir = resolve(".simula/launch/artifacts");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 880 } });
  const other = await browser.newContext();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const user = page.request;
  const post = (path: string, data: unknown) =>
    user.post(base + "/api/" + path, { data });
  page.setDefaultTimeout(10000);
  try {
    await post("session", { name: "Jornadas controladas" });
    await other.request.post(base + "/api/session", {
      data: { name: "Outro espaço" },
    });
    const study = await (
      await post("studies", { reviewed: true, input: onboardingStudy })
    ).json();
    await page.goto(base + "/studies/" + study.id);
    await page.getByRole("button", { name: "Testar agenda A/B" }).click();
    await page
      .getByText(/Reserva estimada de .*2,88 para 24 tentativas/)
      .waitFor();
    await page.getByRole("button", { name: "Preparar 24 execuções" }).click();
    await page.getByRole("button", { name: /Gerar credencial/ }).click();
    const key = page.getByLabel(/SIMULA_AGENT_TOKEN/);
    await key.waitFor();
    const token = await key.inputValue();
    await page.getByRole("button", { name: "Ocultar credencial" }).click();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "mobile overflow",
    );
    assert.equal((await post("privacy/delete", {})).ok(), false);
    async function worker(path: string, body?: unknown) {
      const r = await fetch(base + "/api/agents" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.ok(r.ok, path + " " + r.status);
      return r.json();
    }
    const { runs }: { runs: TrialRun[] } = await worker("");
    assert.equal(runs.length, 24);
    assert.ok(runs.every((r) => r.guided === (r.variant === "B")));
    assert.equal(runs.filter((r) => r.control).length, 12);
    assert.ok(
      runs.every(
        (r) => !r.variantName && ["controle", "perfil"].includes(r.persona.id),
      ),
    );
    for (const r of runs) {
      const root = "/" + r.id;
      await worker(root + "/claim", {});
      let index = 0;
      const result = await runBrowserTrial(
        r,
        async () => ({ action: actions[index++], tokens: 1 }),
        async () => (await worker(root)).run.status === "running",
        async (e) => {
          await worker(root + "/event", e);
        },
        dir,
      );
      assert.equal(result.outcome, "finished");
      const saved = await worker(root + "/result", {
        state: result.state,
        outcome: result.outcome,
        model: "scripted-local",
        tokens: result.tokens,
        durationMs: result.durationMs,
      });
      assert.equal(saved.run.evaluation.success, true);
    }
    const stored = await (await user.get(base + "/api/agents")).json();
    assert.equal(
      stored.runs.filter(
        (r: TrialRun) =>
          r.status === "completed" &&
          r.evaluation?.success &&
          r.events.length === actions.length,
      ).length,
      24,
    );
    assert.equal(stored.budget.studyReservedBRL[study.id], 2.88);
    assert.equal(stored.budget.workspaceReservedBRL, 2.88);
    await page.reload();
    await page.getByText("Jornadas encerradas no estudo").waitFor();
    assert.equal(
      await page.getByText(/12 de 12 conclusões verificadas/).count(),
      2,
    );
    assert.ok(
      await page
        .getByRole("button", { name: "Preparar 24 execuções" })
        .isDisabled(),
    );
    assert.equal(
      (await post("agents/batch", {})).status(),
      409,
      "workspace cost cap",
    );
    const capture = base + "/api/agents/" + runs[0].id + "/capture/1";
    const image = await user.get(capture);
    assert.equal(image.headers()["content-type"], "image/png");
    assert.equal((await other.request.get(capture)).status(), 404);
    assert.equal(
      (await post("agents/batch", { studyId: study.id })).status(),
      409,
    );
    assert.deepEqual(errors, []);
    assert.equal((await post("privacy/delete", {})).status(), 200);
    await assert.rejects(access(resolve(dir, runs[0].id)));
    console.log(
      "PASS 24 scripted Chromium trials (12 generic), 216 actions, private screenshots, budget, deletion",
    );
  } finally {
    await other.request
      .post(base + "/api/privacy/delete", { data: {} })
      .catch(() => {});
    const results = await user.get(base + "/api/agents").catch(() => undefined);
    if (results?.ok()) {
      for (const r of (await results.json()).runs as TrialRun[]) {
        if (r.status === "ready" || r.status === "running")
          await post("agents/" + r.id + "/cancel", {});
      }
      await post("privacy/delete", {});
    }
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
