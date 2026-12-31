// Run with the local Next server, Supabase Auth and Mailpit only.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chromium, type Page } from "playwright";
import { get, remove } from "../apps/web/lib/db";
import { cleanup, ensureLocal, mail } from "./accounts-local";

const base = "http://127.0.0.1:3007";
const addresses = [0,1].map(() => "test-" + randomUUID() + "@example.com");
const [admin, member] = addresses;
const button = (p: Page, name: RegExp) => p.getByRole("button", { name }).first();

async function signIn(page: Page, email: string, link = false) {
  await page.getByLabel("Seu e-mail").fill(email);
  const code = page.waitForResponse(r => r.url().endsWith("/api/accounts/code"));
  await button(page, /Receber código/).click();
  assert.equal((await code).status(), 200);
  const message = await mail(email);
  const proof = page.getByLabel("Código ou link");
  await proof.waitFor();
  await proof.fill(message);
  const result = page.waitForResponse(r => r.url().endsWith("/api/accounts/verify"));
  await button(page, link ? /Confirmar vínculo/ : /^Entrar$/).click();
  assert.equal((await result).status(), 200);
  await page.locator("main h1").first().waitFor();
}
async function width(page: Page, w: number) {
  await page.setViewportSize({ width: w, height: 900 });
  await page.waitForTimeout(100);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "overflow "+w);
}
async function main() {
  ensureLocal();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: {width:1280, height:900} });
  const reader = await browser.newPage({ viewport: {width:390, height:900} });
  const errors:string[] = [];
  for (const p of [page,reader]) {
    p.setDefaultTimeout(15000);
    p.on("pageerror",e=>errors.push(e.name));
  }
  let workspace = "";
  try {
    const enabled = await (await page.request.get(base+"/api/accounts")).json();
    assert.equal(enabled.enabled,true);
    const init = await page.request.post(base+"/api/session",{ data:{name:"Teste de contas"} });
    assert.equal(init.status(),200);
    const legacy = (await page.context().cookies()).find(c=>c.name==="simula_session");
    assert.ok(legacy);
    workspace = createHash("sha256").update(legacy.value).digest("hex");
    const record = await get<{name:string}>(workspace,"workspace","info");
    assert.equal(record?.name,"Teste de contas","O servidor Next deve usar o mesmo banco local.");
    await page.goto(base+"/settings/privacy");
    await signIn(page,admin,true);
    await page.goto(base+"/settings/privacy");
    await page.getByText("Gerenciar acessos",{exact:true}).waitFor();
    await page.getByLabel("E-mail do membro").fill(member);
    await button(page,/Salvar acesso/).click();
    await page.getByText(/aguardando entrada/).waitFor();
    await width(page,390);
    await width(page,1280);

    await reader.goto(base);
    await reader.getByText("Entrar ou recuperar acesso").waitFor();
    await width(reader,390);
    await signIn(reader,member);
    await reader.getByText("Relatórios compartilhados").waitFor();
    await width(reader,390);
    for (const path of ["privacy/delete","simulation","accounts/member"]) {
      const res = await reader.request.post(base+"/api/"+path,{data:path==="accounts/member"?{email:admin, role:"viewer"}:{}});
      assert.equal(res.status(),403,path);
    }
    for (const path of ["agents","customers","simulation/invalid/export"]) {
      const res = await reader.request.get(base+"/api/"+path);
      assert.equal(res.status(),403,path);
    }
    await reader.goto(base+"/settings/privacy");
    await reader.getByText("Minha conta").waitFor();
    assert.equal(await reader.getByText("Excluir este workspace").count(),0);
    assert.equal(await reader.getByText("Gerenciar acessos",{exact:true}).count(),0);
    page.once("dialog", dialog=>dialog.accept());
    await button(page,/Revogar/).click();
    await page.getByText("Acesso revogado.").waitFor();
    assert.equal((await reader.request.get(base+"/api/state")).status(),401);
    await button(page,/Sair desta sessão/).click();
    await page.getByText("Entrar ou recuperar acesso").waitFor();
    await signIn(page,admin);
    const state = await (await page.request.get(base+"/api/state")).json();
    assert.equal(state.workspace.role,"admin");
    assert.equal(state.workspace.name,"Teste de contas");
    assert.equal((await page.request.post(base+"/api/privacy/delete",{data:{}})).status(),200);
    assert.equal((await page.request.get(base+"/api/state")).status(),401);
    assert.deepEqual(errors,[]);
    console.log("PASS Next + Playwright account link, invitation, reader limits, revocation, logout, recovery, delete and responsive views");
  } finally {
    await browser.close();
    if (workspace) await remove(workspace);
    await cleanup(addresses);
  }
}
main().catch(e => {
  console.error(e instanceof Error ? e.message.split("\n")[0] : "Falha no teste de contas.");
  process.exitCode = 1;
});
