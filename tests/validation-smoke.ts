// Against the dedicated Next server and local Supabase. Fictitious data only.
import assert from "node:assert/strict";
import { chromium, type APIRequestContext } from "playwright";
import { exampleStudy } from "../packages/studies";
import type { ValidationState } from "../packages/validation";

const base = "http://127.0.0.1:3007";

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  page.setDefaultTimeout(15000);
  const other = await browser.newContext();
  const sessions: APIRequestContext[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const button = (name: RegExp) => page.getByRole("button", { name }).click();
  const field = (name: string) => page.locator('[name="' + name + '"]');
  const fill = (name: string, n: number | string) => field(name).fill(String(n));
  const width = async () =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "A página ultrapassou a largura da tela",
    );
  try {
    for (const client of [page.request, other.request]) {
      const session = await client.post(base + "/api/session", {
        data: { name: "Exploração fictícia" },
      });
      assert.equal(session.status(), 200);
      sessions.push(client);
    }
    const created = await page.request.post(base + "/api/studies", {
      data: { input: exampleStudy, reviewed: true },
    });
    assert.equal(created.status(), 200);
    const { id } = await created.json();
    const endpoint = base + "/api/validation/" + id;
    const read = async (): Promise<ValidationState> => {
      const response = await page.request.get(endpoint);
      assert.equal(response.status(), 200);
      return response.json();
    };
    assert.equal((await other.request.get(endpoint)).status(), 404);
    await page.goto(base + "/studies/" + id);
    await button(/^Abrir validação$/);
    await fill("task", "Criar reserva fictícia e conferir o número de confirmação");
    await fill("versions", "A1 e B1 com executor de teste");
    await fill("budget", 5);
    for (const key of ["profiles", "control"]) {
      await fill(key + "Completed", 9);
      await fill(key + "Technical", 0);
      await fill(key + "Cost", 1.1);
      await fill(key + "Alerts", key === "profiles" ? "cadastro | dificuldade" : "plano | preço");
    }
    await field("balanced").check();
    await width();
    await button(/Congelar protocolo/);
    await page.getByText("0 de 12 sessões registradas", { exact: true }).waitFor();
    const initial = await read();
    assert.ok(initial.protocol);
    assert.ok(!Object.hasOwn(initial.protocol.profiles, "alerts"));
    await width();
    for (let i = 0; i < 12; i++) {
      if (i === 2) {
        await page.reload();
        await button(/^Abrir validação$/);
      }
      await field("outcome").selectOption("completed");
      if (i === 0) await fill("issues", "Cadastro | Dificuldade");
      await button(/^Salvar sessão$/);
      await page.getByText(i + 1 + " de 12 sessões registradas", { exact: true }).waitFor();
    }
    await page.getByText("1 de 1 alertas confirmados").waitFor();
    await width();
    await field("action0").selectOption("resolved");
    await fill("reason0","Reteste fictício sem o bloqueio");
    await field("repeat").selectOption("requested");
    await fill("operations", 2.8);
    await fill("sale", 10);
    await button(/^Salvar acompanhamento$/);
    await page.getByText(/Margem direta · 50%/).waitFor();
    const saved = await read();
    assert.equal(saved.report?.humanSessions, 12);
    assert.equal(saved.report?.control.omitted.length, 1);
    assert.equal(saved.report?.adopted, 1);
    assert.equal(saved.report?.retested, 1);
    assert.equal(saved.report?.directCost, 5);
    assert.equal(saved.followup?.repeat,"requested");
    assert.equal(saved.followup?.decisions[0].reason,"Reteste fictício sem o bloqueio");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    await button(/^Abrir validação$/);
    await page.getByText(/Margem direta · 50%/).waitFor();
    await width();
    assert.deepEqual(await read(), saved);
    await page.emulateMedia({media:"print"});
    const printable = await page.locator(".report").innerText();
    assert.match(printable,/Observações por alternativa/);
    assert.match(printable,/cadastro \| dificuldade · 1 de 6/);
    assert.match(printable,/Reteste fictício sem o bloqueio/);
    assert.doesNotMatch(printable,/Margem direta|Continuidade comercial|Custo informado|Por alerta confirmado|por método ·|Novo estudo solicitado/);
    await page.emulateMedia({media:"screen"});
    assert.deepEqual(errors, []);
  } finally {
    try {
      const cleanup = await Promise.all(
        sessions.map((client) => client.post(base + "/api/privacy/delete", { data: {} })),
      );
      assert.ok(
        cleanup.every((response) => response.ok()),
        "Falha ao remover workspace temporário",
      );
    } finally {
      await browser.close();
    }
  }
  console.log(
    "PASS validation: isolated protocol, 12 fictitious sessions, reload, margin, retest, mobile and desktop",
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
