import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { canAccess, handleAccounts, resolveAccess } from "../apps/web/lib/accounts";

const request = (path: string, body?: object) => new NextRequest(
  "http://localhost/api/" + path,
  body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {},
);

test("readers can consult reports but cannot read raw profiles, replay, run, export decisions or delete", () => {
  for (const path of ["state", "studies", "studies/123", "simulation/123"]) {
    assert.equal(canAccess("viewer", "GET", path), true);
    assert.equal(canAccess("viewer", "POST", path), false);
  }
  for (const path of ["customer", "customers", "simulation/123/export", "simulation/123/replay", "agents", "studies/123/extra", "privacy/delete", "unknown"]) {
    assert.equal(canAccess("viewer", "GET", path), false);
  }
});

test("owner and administrator may delete, analysts cannot administer accounts or delete", () => {
  for (const role of ["admin", "owner"] as const)
    assert.equal(canAccess(role, "POST", "privacy/delete"), true);
  assert.equal(canAccess("analyst", "POST", "privacy/delete"), false);
  assert.equal(canAccess("analyst", "POST", "accounts/member"), false);
  assert.equal(canAccess("analyst", "POST", "simulation"), true);
  assert.equal(canAccess("analyst", "GET", "customers"), true);
});

test("account routes are opt-in and reject missing sessions without requiring Supabase", async () => {
  const before = process.env.SIMULA_ACCOUNTS;
  try {
    delete process.env.SIMULA_ACCOUNTS;
    assert.deepEqual(await (await handleAccounts(request("accounts"), [])).json(), { enabled: false });
    assert.equal((await handleAccounts(request("accounts/code", {}), ["code"])).status, 404);
    assert.equal((await handleAccounts(request("accounts/events"), ["events"])).status,404);
    const access = await resolveAccess(request("state"), "state");
    assert.ok("status" in access && access.status === 401);
  } finally {
    if (before !== undefined) process.env.SIMULA_ACCOUNTS = before;
  }
});

test("reject untrusted links, invalid OTP, role escalation, extra parameters and non-JSON before contacting Auth", async () => {
  const previous = { ...process.env };
  try {
    process.env.SIMULA_ACCOUNTS = "true";
    process.env.SUPABASE_URL = "https://example.invalid";
    process.env.SUPABASE_ANON_KEY = "test";
    const email = "member@example.invalid";
    for (const code of ["https://other.invalid/auth/v1/verify?token=test&type=magiclink", "123", "https://example.invalid/auth/v1/verify?type=recovery&token=test"]) {
      const res = await handleAccounts(request("accounts/verify", { email, code }), ["verify"]);
      assert.equal(res.status, 400);
      assert.equal((await res.text()).includes(code), false);
    }
    for (const body of [{ email, role: "admin" }, { email, role: "analyst", workspace: "other" }]) {
      assert.equal((await handleAccounts(request("accounts/member", body), ["member"])).status, 400);
    }
    const req = new NextRequest("http://localhost/api/accounts/code", { method: "POST", body: JSON.stringify({ email }) });
    assert.equal((await handleAccounts(req, ["code"])).status, 415);
  } finally {
    for (const k of ["SIMULA_ACCOUNTS", "SUPABASE_URL", "SUPABASE_ANON_KEY"]) {
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    }
  }
});

test("an initial login and an invalid OTP do not reload the page, an expired scoped session does", async () => {
  const {handleWorkspaceError, setWorkspaceScope, workspaceHeaders} = await import("../apps/web/lib/workspace-client");
  let reloads = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis,"window",{configurable:true,value:{location:{reload:()=>reloads++}}});
  try {
    assert.deepEqual(workspaceHeaders(), {});
    handleWorkspaceError(401,{});
    setWorkspaceScope("tab");
    assert.deepEqual(workspaceHeaders(), {"X-Simula-Scope":"tab"});
    handleWorkspaceError(401,{code:"invalid_code"});
    assert.equal(reloads,0);
    handleWorkspaceError(401,{});
    handleWorkspaceError(401,{});
    assert.equal(reloads,1);
  } finally {
    setWorkspaceScope();
    if (original) Object.defineProperty(globalThis,"window",original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
