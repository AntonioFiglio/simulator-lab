import { chromium, type Browser } from "playwright";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  actionSchema,
  compatibleTrial,
  allowedBookingAction,
  executorPersona,
  instruction,
  trialTokenLimit,
  type ActionEvent,
  evaluate,
  resultSchema,
  type AgentAction,
  type TrialRun,
} from "../../packages/agent-runtime";
import { artifactRoot, saveScreenshot } from "./artifacts";
export class BudgetExceeded extends Error {}
export async function runBrowserTrial(
  run: TrialRun,
  next: (
    observation: string,
    remaining: number,
    signal: AbortSignal,
  ) => Promise<{ action: AgentAction; tokens: number }>,
  active: (signal: AbortSignal) => Promise<boolean>,
  record: (event: ActionEvent, signal: AbortSignal) => Promise<void>,
  artifacts: string,
  maxSteps = 20,
  timeoutMs = 120000,
) {
  let browser: Browser | undefined;
  const started = Date.now();
  let tokens = 0;
  let outcome = "action_limit";
  let error: string | undefined;
  let state: unknown;
  const controller = new AbortController();
  const signal = controller.signal;
  let timedOut = false;
  timeoutMs = Math.max(1, Math.min(timeoutMs, 120000));
  maxSteps = Math.min(maxSteps, 20);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    void browser?.close().catch(() => {});
  }, timeoutMs);
  try {
    if (!compatibleTrial(run)) throw Error("Missão fora do escopo.");
    browser = await chromium.launch({ headless: true, timeout: timeoutMs });
    if (timedOut) throw Error("Tempo de execução excedido.");
    const page = await browser.newPage({ serviceWorkers: "block" });
    const html = await readFile(resolve("tests/fixtures/booking.html"), "utf8");
    await page.route("http://fixture.local/**", (route) =>
      route.fulfill({ contentType: "text/html", body: html }),
    );
    await page.route("**/*", (route) =>
      route.request().url().startsWith("http://fixture.local/")
        ? route.fallback()
        : route.abort(),
    );
    const guided = run.guided ?? run.variant === "B";
    await page.goto(`http://fixture.local/?variant=${guided ? "B" : "A"}`);
    for (let step = 1; step <= maxSteps; step++) {
      if (!(await active(signal))) {
        outcome = "cancelled";
        break;
      }
      const observation =
        (await page.locator("body").innerText()) +
        "\n" +
        (await page
          .locator("input")
          .evaluateAll((inputs) =>
            inputs.map((i) => ({
              label: i.parentElement?.textContent,
              value: (i as HTMLInputElement).value,
            })),
          )
          .then(JSON.stringify));
      if (tokens >= trialTokenLimit) throw new BudgetExceeded();
      const answer = await next(
        observation.slice(0, 6000),
        trialTokenLimit - tokens,
        signal,
      );
      if (
        !Number.isSafeInteger(answer.tokens) ||
        answer.tokens < 0 ||
        !resultSchema.shape.tokens.safeParse(tokens + answer.tokens).success
      )
        throw Error("Medição inválida.");
      tokens += answer.tokens;
      if (tokens > trialTokenLimit) {
        outcome = "token_limit";
        break;
      }
      if (!(await active(signal))) {
        outcome = "cancelled";
        break;
      }
      const action = actionSchema.parse(answer.action);
      if (run.studyId && !allowedBookingAction(action))
        throw Error("Ação fora da missão.");
      let result = "ok";
      try {
        if (action.type === "fill")
          await page
            .getByLabel(action.label, { exact: true })
            .fill(action.value, { timeout: 3000 });
        if (action.type === "click")
          await page
            .getByRole("button", { name: action.label, exact: true })
            .click({ timeout: 3000 });
      } catch {
        result = "Elemento indisponível ou ação inválida.";
      }
      const screenshot = await saveScreenshot(
        artifacts,
        run.id,
        step,
        await page.screenshot(),
      );
      await record(
        {
          step,
          action,
          observation: observation.slice(0, 6000),
          result,
          screenshot,
          tokens: answer.tokens,
        },
        signal,
      );
      if (action.type === "finish") {
        outcome = "finished";
        break;
      }
    }
    state = await page.evaluate(
      () => (window as unknown as { fixtureState: unknown }).fixtureState,
    );
  } catch (cause) {
    outcome =
      cause instanceof BudgetExceeded
        ? "token_limit"
        : timedOut
          ? "timeout"
          : "executor_error";
    error = timedOut
      ? "Tempo de execução excedido."
      : cause instanceof BudgetExceeded
        ? cause.message || "A reserva de tokens não cobre outra chamada."
        : "Falha do executor ou provedor. Consulte a configuração.";
  } finally {
    clearTimeout(timer);
    try {
      await browser?.close();
    } catch {
      outcome = "executor_error";
      error ??= "Falha ao encerrar o navegador.";
    }
  }
  return {
    outcome,
    state,
    evaluation: evaluate(outcome === "finished" ? state : undefined),
    error,
    durationMs: Date.now() - started,
    tokens,
  };
}
export async function runAgentBatch() {
  const base = process.env.SIMULA_BASE_URL ?? "http://127.0.0.1:3000";
  const providerKey = process.env.OFFER_AI_KEY?.trim();
  const u = new URL(base);
  if (
    !["127.0.0.1", "localhost"].includes(u.hostname) ||
    !["http:", "https:"].includes(u.protocol) ||
    u.pathname !== "/" ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error("Executor piloto exige servidor local.");
  if (
    !(process.env.SIMULA_AGENT_TOKEN || process.env.SIMULA_SESSION) ||
    !providerKey ||
    !process.env.OFFER_AI_URL ||
    !process.env.OFFER_AI_MODEL?.trim() ||
    process.env.OFFER_AI_MODEL.length > 200
  )
    throw Error(
      "Configure SIMULA_AGENT_TOKEN ou SIMULA_SESSION, OFFER_AI_URL, OFFER_AI_MODEL e OFFER_AI_KEY.",
    );
  const endpoint = new URL(process.env.OFFER_AI_URL);
  if (endpoint.protocol !== "https:") throw Error("Provedor exige HTTPS.");
  const auth: Record<string, string> = process.env.SIMULA_AGENT_TOKEN
    ? { Authorization: `Bearer ${process.env.SIMULA_AGENT_TOKEN}` }
    : { Cookie: `simula_session=${process.env.SIMULA_SESSION}` };
  async function api(path: string, body?: unknown, signal?: AbortSignal) {
    const r = await fetch(`${u.origin}/api/agents${path}`, {
      redirect: "error",
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...auth,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([
        AbortSignal.timeout(30000),
        ...(signal ? [signal] : []),
      ]),
    });
    if (!r.ok) throw Error(`API indisponível (${r.status}).`);
    return r.json();
  }
  const artifacts = artifactRoot();
  const batch = await api("");
  if (!batch.enabled) throw Error("Modo de agentes desativado no servidor.");
  for (const run of batch.runs.filter((r: TrialRun) => r.status === "ready")) {
    if (!compatibleTrial(run)) throw Error("Executor incompatível.");
    await api(`/${run.id}/claim`, {});
    const result = await runBrowserTrial(
      run,
      async (observation, remaining, signal) => {
        const messages = [
          {
            role: "system",
            content: instruction,
          },
          {
            role: "user",
            content: JSON.stringify({
              persona: executorPersona(run),
              task: run.task,
              observation,
            }),
          },
        ];
        if (
          Buffer.byteLength(JSON.stringify(messages), "utf8") + 1000 >
          remaining
        )
          throw new BudgetExceeded();
        const r = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${providerKey}`,
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
          redirect: "error",
          body: JSON.stringify({
            model: process.env.OFFER_AI_MODEL,
            max_tokens: Math.min(500, Math.floor(remaining / 2)),
            temperature: 0,
            response_format: { type: "json_object" },
            messages,
          }),
        });
        if (!r.ok) throw Error("Provedor indisponível.");
        const d = await r.json();
        // Account for a metered response even when the generated JSON is invalid.
        let action;
        try {
          action = JSON.parse(d.choices[0].message.content);
        } catch {
          action = null;
        }
        return { action, tokens: d.usage?.total_tokens };
      },
      async (signal) => {
        const current = await api(`/${run.id}`, undefined, signal);
        if (current.budgetAllowed !== true)
          throw new BudgetExceeded(
            "Autorização financeira alterada. Confira os limites do laboratório.",
          );
        return (
          current.enabled &&
          current.run.status === "running" &&
          !current.run.cancelRequested
        );
      },
      (event, signal) => api(`/${run.id}/event`, event, signal),
      artifacts,
    );
    const saved = await api(`/${run.id}/result`, {
      outcome: result.outcome,
      state: result.state,
      error: result.error,
      durationMs: result.durationMs,
      tokens: result.tokens,
      model: process.env.OFFER_AI_MODEL,
    });
    console.log(
      run.id,
      saved.run.outcome,
      saved.run.evaluation?.success ? "sucesso verificado" : "não concluído",
    );
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]).endsWith("/services/agents/run.ts")
)
  runAgentBatch().catch(() => {
    console.error(
      "Execução interrompida. Confira modo, sessão, provedor e conectividade; tentativas ativas ficam registradas.",
    );
    process.exitCode = 1;
  });
