import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { onboardingStudy } from "../packages/studies";

async function main() {
  const base = "http://127.0.0.1:3007";
  assert.equal(process.env.SUPABASE_URL, "http://127.0.0.1:57451");
  const token = (await readFile(".simula/session", "utf8")).trim();
  const headers = {
    Cookie: "simula_session=" + token,
    "Content-Type": "application/json",
  };
  const endpoint = base + "/api/studies";
  const create = () =>
    fetch(endpoint, {
      headers,
      method: "POST",
      body: JSON.stringify({ reviewed: true, input: onboardingStudy }),
    });
  if (process.env.SIMULA_STUDIES_DISABLED !== "true") {
    assert.equal((await create()).status, 200);
    return;
  }
  const result = await create();
  assert.ok([400, 403].includes(result.status));
  const entries = await (await fetch(endpoint, { headers })).json();
  assert.equal(entries.length, 1);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page
      .context()
      .addCookies([{ name: "simula_session", value: token, url: base }]);
    await page.goto(base + "/studies/" + entries[0].id);
    await page
      .getByText("Índice de compatibilidade")
      .waitFor({ timeout: 8000 });
    assert.equal(
      await page
        .getByRole("button", { name: /Revisar uma cópia|Testar agenda/ })
        .count(),
      0,
    );
    await page.getByRole("button", { name: /← Estudos/ }).click();
    await page
      .getByRole("button", { name: /Ver relatório/ })
      .waitFor({ timeout: 8000 });
    assert.equal(
      await page.getByRole("button", { name: /Novo estudo/ }).count(),
      0,
    );
    console.log("PASS read-only study history after feature rollback");
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
