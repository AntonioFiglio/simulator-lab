import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { exampleStudy, evaluateStudy } from "../packages/studies";
async function main() {
  const base = "http://127.0.0.1:3007";
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 920 },
  });
  page.setDefaultTimeout(8000);
  const other = await browser.newContext();
  const post = (path: string, data: unknown, client = page.request) =>
    client.post(base + "/api/" + path, { data });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (name: RegExp) =>
    page.getByRole("button", { name }).first().click();
  const save = async () => {
    const confirm = page.getByRole("checkbox", {
      name: /Revisei os critérios/,
    });
    await confirm.check();
    await click(/Comparar alternativas/);
    await page.getByText("Índice de compatibilidade").waitFor();
    return page.url().split("/").at(-1)!;
  };
  const width = async (w: number) => {
    await page.setViewportSize({ width: w, height: 890 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      true,
      "overflow " + w,
    );
  };
  try {
    await mkdir(".simula/launch", { recursive: true });
    await post("session", { name: "Estudos sem base" });
    await post("session", { name: "Outro" }, other.request);
    await page.goto(base);
    await click(/Comparar propostas/);
    await click(/Usar exemplo de agenda/);
    assert.ok(
      await page
        .getByRole("button", { name: /Comparar alternativas/ })
        .isDisabled(),
    );
    await width(390);
    assert.equal(
      (
        await post("studies", { input: exampleStudy, reviewed: false })
      ).status(),
      400,
    );
    const id = await save();
    const endpoint = base + "/api/studies/" + id;
    const actual = await (await page.request.get(endpoint)).json();
    assert.deepEqual(actual.result, evaluateStudy(exampleStudy));
    assert.equal((await other.request.get(endpoint)).ok(), false);
    assert.equal(
      (
        await post(
          "studies",
          { input: exampleStudy, reviewed: true, parentId: id },
          other.request,
        )
      ).ok(),
      false,
    );
    assert.equal(
      (
        await post("studies/" + id, { input: exampleStudy, reviewed: true })
      ).ok(),
      false,
    );
    await width(390);
    await page.screenshot({ path: ".simula/launch/report-mobile.png" });
    await width(1280);
    await page.screenshot({ path: ".simula/launch/report.png" });
    await page.reload();
    await page.getByText("Índice de compatibilidade").waitFor();
    const downloading = page.waitForEvent("download");
    await click(/Exportar JSON/);
    const file = await downloading;
    const { readFile } = await import("node:fs/promises");
    assert.deepEqual(
      JSON.parse(await readFile(await file.path(), "utf8")),
      actual,
    );
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".report button:visible").count(), 0);
    const pdf = await page.pdf({
      format: "A4",
      path: ".simula/launch/relatorio-exemplo.pdf",
    });
    assert.ok(pdf.length > 15000);
    await page.emulateMedia({ media: "screen" });
    await click(/Revisar uma cópia/);
    const next = await save();
    assert.notEqual(next, id);
    assert.equal(
      (await (await page.request.get(base + "/api/studies/" + next)).json())
        .parentId,
      id,
    );
    assert.deepEqual(await (await page.request.get(endpoint)).json(), actual);
    await click(/← Estudos/);
    await page.getByText("Estudos salvos").waitFor();
    assert.equal(
      await page.getByRole("button", { name: /Ver relatório/ }).count(),
      2,
    );
    const { id: datasetId } = await (await post("demo", {})).json();
    const data = {
      datasetId,
      category: "Bem-estar",
      criteria: exampleStudy.criteria,
    };
    const profiles = await (await post("studies/profiles", data)).json();
    assert.ok(
      profiles.length > 1 &&
        profiles.every(
          (p: any) => p.basis === "assumption" && p.referencePrice > 0,
        ),
    );
    assert.equal(
      (await post("studies/profiles", data, other.request)).ok(),
      false,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS studies: empty workspace, review, isolation, copies, export, PDF, import, mobile and desktop",
    );
  } finally {
    await Promise.all(
      [page.request, other.request].map((c) =>
        post("privacy/delete", {}, c).catch(() => {}),
      ),
    );
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
