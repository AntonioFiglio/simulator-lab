import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3007";
async function main() {
  if (
    process.env.SUPABASE_URL !== "http://127.0.0.1:57451" ||
    process.env.SIMULA_QUEUE_MODE !== "true"
  )
    throw Error("Use somente o banco de testes local com fila.");
  const browser = await chromium.launch({ args: ["--disable-webgl"] });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const client = page.request;
  const call = async (path: string, data?: unknown) => {
    const res = await client.fetch(base + "/api/" + path, {
      method: data ? "POST" : "GET",
      data,
    });
    assert.ok(
      res.ok(),
      path + " " + res.status() + " " + (!res.ok() ? await res.text() : ""),
    );
    return res.json();
  };
  let id = "";
  try {
    await call("session", { name: "Fila de teste" });
    assert.equal((await call("state")).queueEnabled, true);
    const preview = await (
      await client.post(base + "/api/import/preview", {
        multipart: {
          file: {
            name: "historico.csv",
            mimeType: "text/csv",
            buffer: await readFile("apps/web/public/examples/historico.csv"),
          },
        },
      })
    ).json();
    const { id: datasetId } = await call("import/confirm", {
      id: preview.id,
      mapping: {
        customer_id: "customer_id",
        order_id: "order_id",
        product: "product_name",
        purchased_at: "purchased_at",
        quantity: "quantity",
        unit_price: "unit_price",
        category: "category",
      },
      locale: "en-US",
    });
    const offer = await call("offer/review", {
      title: "Agenda de teste",
      description: "Agendamento em avaliação",
      kind: "service",
      price: 20,
      statedBenefits: [],
      humanReviewed: true,
    });
    const sim = await call("simulation", {
      datasetId,
      offerId: offer.id,
      segments: [],
      seed: 10,
      discount: 15,
      costIncrease: 10,
    });
    id = sim.id;
    const apiPath = "simulation/" + id;
    assert.equal((await call(apiPath)).status, "ready");
    assert.equal(
      (await client.post(base + "/api/privacy/delete", { data: {} })).ok(),
      false,
    );
    await page.goto(base + "/simulations/" + id + "/lab");
    await page.getByRole("button", { name: "Cancelar execução" }).click();
    await page.getByRole("button", { name: "Retomar processamento" }).waitFor();
    assert.equal((await call(apiPath)).status, "partial_failure");
    await page.getByRole("button", { name: "Retomar processamento" }).click();
    await page.getByRole("button", { name: "Cancelar execução" }).waitFor();
    const output = await promisify(execFile)(process.execPath, [
      "--conditions=react-server",
      "--import",
      "tsx",
      "services/queue/worker.ts",
      "--once",
    ]);
    assert.match(output.stdout, /Tentativa processada/);
    await page.getByText("Concluída", { exact: true }).first().waitFor();
    await page.getByText("Sem base para avaliar").waitFor();
    await page.getByText("Desconhecida", { exact: true }).first().waitFor();
    const saved = await call(apiPath);
    assert.equal(saved.insufficient.current, 2);
    assert.equal(saved.processed, 2);
    const exported = await call(apiPath + "/export");
    assert.equal(exported.decisions.length, 6);
    assert.ok(
      exported.decisions.every(
        (d: any) => !Object.hasOwn(d, "affinityScore") && d.insufficientReason,
      ),
    );
    await page.getByRole("button", { name: "Usar tabela" }).click();
    await page
      .getByText("Falta a categoria da oferta.", { exact: true })
      .first()
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS queue API and UI, cancellation, resume, real worker process, missing data, no WebGL and exported evidence",
    );
  } finally {
    if (id)
      await client
        .post(base + "/api/simulation/" + id + "/cancel", { data: {} })
        .catch(() => {});
    await client
      .post(base + "/api/privacy/delete", { data: {} })
      .catch(() => {});
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
