// Run explicitly with an isolated local Supabase + Mailpit. Never target a cloud URL.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cleanup, ensureLocal, local, mail } from "./accounts-local";
import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { handleAccounts, resolveAccess } from "../apps/web/lib/accounts";
import { get, put, remove } from "../apps/web/lib/db";
import { supabaseAdmin } from "../apps/web/lib/supabase";

const addresses = [0, 1, 2].map(() => "simula-" + randomUUID() + "@example.com");
const [admin, member, outsider] = addresses;
const token = () => randomBytes(32).toString("hex");
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const legacy = token(), other = token();
const workspace = digest(legacy);
const userIds = new Set<string>();

const scopes = new Map<string,string>();
function request(action: string, cookie?: string, input?: object) {
  const scope = cookie && scopes.get(cookie);
  return new NextRequest("http://localhost/api/" + action, {
    method: input ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(scope ? {"X-Simula-Scope":scope} : {}), ...(cookie ? { cookie: "simula_session=" + cookie } : {}) },
    body: input && JSON.stringify(input),
  });
}
async function account(action: string, cookie?: string, body?: object, expected = 200) {
  const res = await handleAccounts(request("accounts/" + action, cookie, body), action ? [action] : []);
  assert.equal(res.status, expected, "status for accounts/" + action + " = " + res.status);
  return res;
}
async function access(cookie: string, action: string, expected: number | string, body?: object) {
  const result = await resolveAccess(request(action, cookie, body), action);
  assert.equal(result instanceof NextResponse ? result.status : result.role, expected, action);
  return result;
}
async function remember(cookie:string, role:string) {
  scopes.delete(cookie);
  const grant = await access(cookie, "state", role);
  if(!("scope" in grant) || typeof grant.scope !== "string" || !grant.scope) throw Error("Escopo da sessão ausente.");
  assert.ok(!grant.scope.includes(workspace));
  scopes.set(cookie,grant.scope);
  return grant.scope;
}
async function code(email: string) {
  const result = await supabaseAdmin().auth.admin.generateLink({ type: "magiclink", email });
  if (result.error || result.data.user.email !== email) throw Error("Falha na emissão do OTP local.");
  userIds.add(result.data.user.id);
  return result.data.properties.email_otp;
}
function session(result: NextResponse) {
  const cookie = result.cookies.get("simula_session");
  assert.ok(cookie?.httpOnly && cookie.sameSite === "strict" && cookie.maxAge === 86400);
  assert.ok(/^[a-f0-9]{64}$/.test(cookie.value));
  return cookie.value;
}

async function main() {
  ensureLocal();
  const anon = createClient(local, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const db = createClient(local,process.env.SUPABASE_SECRET_KEY!, {auth: {persistSession: false}});
  const past = new Date(Date.now()-60000).toISOString();
  try {
    const {error} = await anon.rpc("simula_account", {p_action: "resolve", p_token: digest(legacy)});
    assert.ok(error);
    for (const table of ["simula_organizations", "simula_members", "simula_sessions", "simula_auth_limits"])
      assert.ok((await anon.from(table).select("*").limit(1)).error);
    await put(workspace, "workspace", "info", { name: "Conta local", role: "owner" });
    await put(digest(other), "workspace", "info", { name: "Outro espaço", role: "owner" });
    await put(workspace, "dataset", "check", { preserved: true });
    await access(legacy, "state", "owner");
    await account("logout", legacy, {}, 409);
    await account("code", undefined, { email: admin, link: true }, 401);
    await account("code", legacy, { email: admin, link: true });
    const proof = await mail(admin);
    const signed = await account("verify", legacy, { email: admin, link: true, code: proof });
    const owner = session(signed);
    assert.ok(owner !== legacy);
    await access(legacy, "state", 401);
    delete process.env.SIMULA_ACCOUNTS;
    await access(legacy, "state", 401);
    await access(owner, "state", 401);
    await access(other, "state", "owner");
    process.env.SIMULA_ACCOUNTS = "true";
    await access(owner,"privacy/delete",409,{});
    await account("member",owner,{email:member,role:"viewer"},409);
    await remember(owner,"admin");
    await account("verify", undefined, {email: admin, code: proof}, 401);
    const status = await (await account("",owner)).json();
    assert.equal(status.email === admin, true);
    assert.equal(status.members.length,1);
    assert.deepEqual(await get(workspace,"dataset","check"), { preserved: true });
    console.log("PASS Supabase Auth + Mailpit, cookie rotation, replay blocked, linked workspace protected with accounts off");

    await account("member", owner, { email: member, role: "viewer" });
    await account("member", owner, { email: admin, role: "remove" }, 403);
    const pending = await db.from("simula_members").update({pending_until:past}).eq("workspace",workspace).eq("email",member).select("role");
    assert.equal(pending.data?.length,1);
    await account("verify",undefined,{email:member,code:await code(member)},403);
    await account("member",owner,{email:member,role:"viewer"});
    const reader = session(await account("verify", undefined, { email: member, code: await code(member) }));
    await remember(reader,"viewer");
    await access(reader, "customers", 403);
    await access(reader, "simulation", 403, {});
    await account("member", reader, { email: outsider, role: "analyst" }, 403);
    assert.equal((await (await account("",reader)).json()).members, undefined);
    await account("member", owner, { email: member, role: "analyst" });
    await access(reader, "simulation", "analyst", {});
    await access(reader, "privacy/delete", 403, {});
    await account("member",owner,{email:member,role:"viewer"});
    await access(reader,"simulation",403,{});
    await account("member", owner, { email: member, role: "remove" });
    await access(reader, "state", 401);
    await account("verify", undefined, { email: member, code: await code(member) }, 403);
    console.log("PASS pending member, permissions, live downgrade/upgrade, revocation and blocked return");

    const separate = session(await account("verify", other, { email: outsider, link:true, code:await code(outsider) }));
    await remember(separate,"admin");
    await account("switch", separate, {id:status.organizations[0].id},403);
    await account("member", separate, {email:admin, role:"analyst"});
    await account("logout",owner,{});
    await access(owner, "state", 401);
    const restored = session(await account("verify", undefined, {email:admin, code:await code(admin)}));
    const previous = await remember(restored,"admin");
    const restoredInfo = await (await account("",restored)).json();
    assert.equal(restoredInfo.organizations.length,2);
    await access(restored,"state","admin");
    const destination = restoredInfo.organizations.find((org:{active:boolean}) => !org.active);
    await account("switch",restored,{id:destination.id});
    await access(restored,"financial",409,{});
    await access(restored,"state",409);
    await account("member",restored,{email:member,role:"viewer"},409);
    await account("logout",restored,{},409);
    await account("switch",restored,{id:status.organizations[0].id},409);
    await account("",restored,undefined,409);
    const current = await remember(restored,"analyst");
    assert.ok(current !== previous);
    const switched = await access(restored,"state","analyst");
    assert.ok("workspace" in switched && switched.workspace === digest(other));
    console.log("PASS logout, recovery by numeric OTP, isolation and authorized workspace switch");

    const expiredSession = session(await account("verify", undefined, {email:admin, code:await code(admin)}));
    await remember(expiredSession,"admin");
    const expired = await db.from("simula_sessions").update({expires_at:past}).eq("token_hash",digest(expiredSession)).select("expires_at");
    assert.equal(expired.data?.length,1);
    await access(expiredSession,"state",401);
    await account("member",expiredSession,{email:member,role:"viewer"},401);
    await account("",expiredSession,undefined,401);
    scopes.delete(expiredSession);
    const recheck = await (await account("",expiredSession)).json();
    assert.deepEqual(recheck,{enabled:true});
    for(let i=1;i<=19;i++) await account("member",separate,{email:"member-"+i+"@example.invalid",role:"viewer"},i<19?200:409);
    console.log("PASS expired invitation, session expiry and workspace member limit");
    const unused = "test-" + randomUUID() + "@example.com";
    for(let i=0;i<4;i++) await account("code",undefined,{email:unused});
    await account("code",undefined,{email:unused},429);
    for(let i=0;i<8;i++) await account("verify",undefined,{email:unused,code:"000000"},401);
    await account("verify",undefined,{email:unused,code:"000000"},429);
    await remove(digest(other));
    await access(restored,"state",401);
    await access(separate,"state",401);
    console.log("PASS throttling and cascading removal");
  } finally {
    process.env.SIMULA_ACCOUNTS = "true";
    await remove(workspace);
    await remove(digest(other));
    await cleanup(addresses,userIds);
  }
}
main().catch(e => {
  console.error(e instanceof Error ? e.message : "Falha na integração local de contas.");
  process.exitCode = 1;
});
