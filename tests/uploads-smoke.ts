import assert from "node:assert/strict";
import { chromium } from "playwright";
async function main() {
  const browser = await chromium.launch();
  const base = "http://127.0.0.1:3007";
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  const errors: string[] = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  const csv = Buffer.from(
    "customer_id,order_id,purchased_at,product,unit_price,quantity,notes\n" +
      Array.from(
        { length: 5000 },
        (_, i) =>
          (i % 20) +
          "," +
          i +
          ",2026-01-01,Item,19.99,1," +
          "a".repeat(1024) +
          "\n",
      ).join(""),
  );
  let created = false;
  try {
    const session = await page.request.post(base + "/api/session", {
      data: { name: "Teste do importador grande" },
    });
    assert.equal(session.status(), 200);
    created = true;
    await page.goto(base + "/data/import");
    let parts = 0;
    page.on("response", (r) => {
      if (r.url().endsWith("uploads/part") && r.status() === 200) parts++;
      if (r.status() >= 400 && r.url().includes("/api/"))
        errors.push(r.url() + " " + r.status());
    });
    await page
      .locator("input[type=file]")
      .setInputFiles({ name: "grande.csv", mimeType: "text/csv", buffer: csv });
    await page.getByRole("heading", { name: /Prévia da importação/ }).waitFor();
    assert.equal(parts, 3);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "overflow",
    );
    await page.locator("select").first().selectOption("en-US");
    const completed = page.waitForResponse((r) =>
      r.url().endsWith("/api/import/confirm"),
    );
    await page
      .getByRole("button", { name: "Confirmar e gerar população" })
      .click();
    assert.equal((await completed).status(), 200);
    await page.waitForURL("**/customers");
    const state = await (await page.request.get(base + "/api/state")).json();
    assert.equal(state.datasets[0].quality.accepted, 5000);
    assert.equal(state.datasets[0].profileCount, 20);
    assert.deepEqual(errors, []);
    console.log(
      "Chromium 390px",
      csv.length,
      "bytes",
      parts,
      "partes",
      state.datasets[0].quality.accepted,
      "linhas",
    );
  } finally {
    try {
      if (created)
        assert.equal(
          (
            await page.request.post(base + "/api/privacy/delete", { data: {} })
          ).status(),
          200,
        );
    } finally {
      await browser.close();
    }
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
