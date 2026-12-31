import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { decodeRecord } from "./storage-codec";
import { storageFailure, supabaseAdmin } from "./supabase";
import type { Database } from "./supabase.types";

type Role = "owner" | "admin" | "analyst" | "viewer";
type Identity = { workspace: string; role: Exclude<Role, "owner"> };
type Info = { name: string; createdAt?: string };
type Access = { workspace: string; role: Role; info: Info; scope: string };
type AccountResult =
  | Identity
  | { error: "expired" | "forbidden" | "limit" | "changed" }
  | { ok: true }
  | { email: string; role: Identity["role"]; organizations: unknown[]; members?: unknown[] };
type AccountDb = { public: Database["public"] & {
  Functions: {
    simula_account_history: {
      Args: { p_token: string; p_scope: string | null };
      Returns: { events: unknown[] } | { error: "changed" | "forbidden" | "expired" };
    };
    simula_auth_limit: {
      Args: { p_bucket: string; p_verify: boolean; p_email?: string };
      Returns: "limited" | "skip" | "ok";
    };
    simula_sign_in: {
      Args: { p_user: string; p_token: string; p_claim?: string; p_label?: string };
      Returns: "denied" | "claimed" | "ok";
    };
    simula_account: {
      Args: { p_token: string; p_action: string; p_email?: string; p_role?: string; p_organization?: string; p_scope?: string };
      Returns: AccountResult;
    };
  };
} };

const accounts = () => supabaseAdmin() as unknown as SupabaseClient<AccountDb>;
const enabled = () => process.env.SIMULA_ACCOUNTS === "true" && !!process.env.SUPABASE_ANON_KEY;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
// Correlate each tab with the session and workspace it actually rendered.
// This digest is not an access credential. Also checked by simula_account.
const tabScope = (key: string, workspace: string) => hash("simula-scope:" + key + ":" + workspace);
const changed = () => response({
  code: "workspace_changed",
  error: "A sessão ou o workspace mudou. Recarregue a página antes de continuar.",
}, 409);
const sessionKey = (req: NextRequest) => {
  const value = req.cookies.get("simula_session")?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? hash(value) : undefined;
};
const response = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
const failure = (error: string, status = 400) => response({ error }, status);
const expired = () => failure("Sessão encerrada. Entre novamente com seu e-mail.", 401);
const forbidden = () => failure("Seu perfil não permite essa ação.", 403);

function withCookie(req: NextRequest, value: string) {
  const res = response({ ok: true });
  res.cookies.set("simula_session", value, {
    httpOnly: true, sameSite: "strict", path: "/",
    secure: req.nextUrl.protocol === "https:", maxAge: value ? 86400 : 0,
  });
  return res;
}

// The marker lives outside the v1/v2 payload. Always enforce it, including
// during an opt-out or configuration failure after a workspace was linked.
async function workspaceInfo(workspace: string) {
  const { data, error } = await supabaseAdmin().from("simula_records")
    .select("data").eq("workspace", workspace).eq("kind", "workspace").eq("id", "info").maybeSingle();
  if (error) storageFailure(error);
  if (!data) return;
  const envelope = data.data;
  return {
    linked: !!envelope && typeof envelope === "object" && "linked" in envelope,
    info: decodeRecord<Info>(envelope),
  };
}

async function account(args: AccountDb["public"]["Functions"]["simula_account"]["Args"]) {
  const { data, error } = await accounts().rpc("simula_account", args);
  if (error) storageFailure(error);
  if (!data) throw Error("Conta indisponível.");
  return data;
}

export function canAccess(role: Role, method: string, action: string) {
  if (role === "owner" || role === "admin") return true;
  if (role === "analyst") return !/^(privacy|accounts)(\/|$)/.test(action);
  return role === "viewer" && method === "GET" &&
    /^(state|studies(\/[^/]+)?|simulation\/[^/]+)$/.test(action);
}

export async function resolveAccess(req: NextRequest, action: string): Promise<Access | NextResponse> {
  const key = sessionKey(req);
  if (!key) return failure("Abra um workspace para continuar.", 401);
  const sent = req.headers.get("X-Simula-Scope");
  const legacy = await workspaceInfo(key);
  if (legacy) {
    if (legacy.linked) return expired();
    const scope = tabScope(key, key);
    if (sent !== null && sent !== scope) return changed();
    return { workspace: key, role: "owner", info: legacy.info, scope };
  }
  if (!enabled()) return failure("Workspace indisponível.", 401);
  const access = await account({ p_token: key, p_action: "resolve" });
  if (!("workspace" in access)) return expired();
  const scope = tabScope(key, access.workspace);
  if ((sent !== null || req.method !== "GET") && sent !== scope) return changed();
  if (!canAccess(access.role, req.method, action)) return forbidden();
  const active = await workspaceInfo(access.workspace);
  if (!active?.linked) return expired();
  return { ...access, info: active.info, scope };
}

const email = z.string().trim().max(254).email().toLowerCase();
const signIn = z.object({ email, link: z.boolean().default(false) }).strict();
const verify = signIn.extend({ code: z.string().trim().min(1).max(2048) });
const member = z.object({ email, role: z.enum(["analyst", "viewer", "remove"]) }).strict();
const change = z.object({ id: z.string().uuid() }).strict();

function credentials(email: string, code: string) {
  if (/^\d{6,10}$/.test(code)) return { email, token: code, type: "email" as const };
  // Default Supabase templates contain an action link. Never follow user URLs.
  try {
    const link = new URL(code);
    const expected = new URL(process.env.SUPABASE_URL!);
    const token = link.searchParams.get("token");
    if (link.origin === expected.origin && !link.username && !link.password &&
        link.pathname === "/auth/v1/verify" && token && /^[\w-]{32,256}$/.test(token) &&
        ["signup", "magiclink", "email"].includes(link.searchParams.get("type") ?? ""))
      return { token_hash: token, type: "email" as const };
  } catch { /* invalid code */ }
}

async function authenticate(req: NextRequest, action: "code" | "verify", body: unknown) {
  const input = action === "code" ? signIn.parse(body) : verify.parse(body);
  const proof = "code" in input ? credentials(input.email, input.code as string) : undefined;
  if (action === "verify" && !proof) return failure("Use o código ou o link original enviado por e-mail.");
  const key = sessionKey(req);
  const legacy = key && await workspaceInfo(key);
  if (input.link && (!legacy || legacy.linked)) return expired();
  const sent = req.headers.get("X-Simula-Scope");
  if (sent !== null && (!key || !input.link || sent !== tabScope(key, key))) return changed();
  if (!input.link && key && !legacy &&
      "workspace" in await account({ p_token: key, p_action: "resolve" })) return changed();
  if (!input.link && legacy && !legacy.linked)
    return failure("Vincule este workspace em Privacidade antes de trocar de conta.", 409);

  const { data: gate, error } = await accounts().rpc("simula_auth_limit", {
    p_bucket: hash(action + "/" + input.email), p_verify: action === "verify",
    p_email: action === "code" && !input.link ? input.email : undefined,
  });
  if (error) storageFailure(error);
  if (gate === "limited") return failure("Limite de tentativas. Aguarde 15 minutos.", 429);
  if (gate === "skip") return response({ ok: true });

  // Never authenticate on the shared service-role client.
  const { auth } = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, init) => fetch(url, {
      ...init, cache: "no-store", signal: AbortSignal.timeout(15000),
    }) },
  });
  if (!proof) {
    const { error: sent } = await auth.signInWithOtp({ email: input.email });
    if (sent) return sent.status === 429
      ? failure("Aguarde antes de pedir outro código.", 429)
      : failure("Não foi possível enviar o código. Tente novamente.", 503);
    return response({ ok: true });
  }
  const { data, error: invalid } = await auth.verifyOtp(proof);
  const user = data.user;
  // No provider access or refresh token is stored or sent to the browser.
  if (data.session) await auth.signOut({ scope: "local" });
  if (invalid || !user?.email_confirmed_at || user.email?.toLowerCase() !== input.email)
    return response({code:"invalid_code", error:"Código inválido ou expirado. Peça outro código."}, 401);
  const value = randomBytes(32).toString("hex");
  const result = await accounts().rpc("simula_sign_in", {
    p_user: user.id, p_token: hash(value),
    p_claim: input.link ? key : undefined,
    p_label: input.link && legacy ? legacy.info.name : undefined,
  });
  if (result.error) storageFailure(result.error);
  if (result.data !== "ok") return failure("Nenhum acesso disponível para esta conta.", 403);
  return withCookie(req, value);
}

export async function handleAccounts(req: NextRequest, path: string[]) {
  const action = path.join("/");
  const status = req.method === "GET" && !action;
  if (!enabled()) return status ? response({ enabled: false }) : failure("Contas desativadas.", 404);
  try {
    const key = sessionKey(req);
    const p_scope = req.headers.get("X-Simula-Scope") ?? undefined;
    if (req.method === "GET" && action === "events") {
      if (!key) return expired();
      const { data, error } = await accounts().rpc("simula_account_history", {
        p_token: key, p_scope: p_scope ?? null,
      });
      if (error) storageFailure(error);
      if (!data) return expired();
      if ("error" in data) {
        if (data.error === "changed") return changed();
        return data.error === "forbidden" ? forbidden() : expired();
      }
      return response(data);
    }
    if (status) {
      if (!key) return p_scope ? expired() : response({ enabled: true });
      if (p_scope === tabScope(key, key)) {
        const legacy = await workspaceInfo(key);
        return legacy && !legacy.linked ? response({ enabled: true }) : expired();
      }
      const data = await account({ p_token: key, p_action: "status", p_scope });
      if ("error" in data && data.error === "changed") return changed();
      if (p_scope && "error" in data) return expired();
      return response("email" in data ? { enabled: true, ...data } : { enabled: true });
    }
    if (req.method !== "POST") return failure("Método não permitido.", 405);
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return failure("Envie JSON.", 415);
    if (Number(req.headers.get("content-length")) > 4096) return failure("Pedido muito grande.", 413);
    const raw = await req.text();
    if (raw.length > 4096) return failure("Pedido muito grande.", 413);
    const body: unknown = JSON.parse(raw);
    if (action === "code" || action === "verify") return await authenticate(req, action, body);
    const edit = action === "member" ? member.parse(body) : undefined;
    const target = action === "switch" ? change.parse(body) : undefined;
    if (!edit && !target && action !== "logout") return failure("Ação desconhecida.", 404);
    if (!key) return expired();
    if (action === "logout") {
      const legacy = await workspaceInfo(key);
      if (legacy && !legacy.linked) return failure("Vincule o workspace antes de sair.", 409);
    }
    const result = await account({
      p_token: key, p_action: action, p_email: edit?.email, p_role: edit?.role,
      p_organization: target?.id, p_scope,
    });
    if ("error" in result) {
      if (result.error === "changed") return changed();
      if (result.error === "limit") return failure("Limite de 20 membros por workspace.", 409);
      return result.error === "expired" ? expired() : forbidden();
    }
    return action === "logout" ? withCookie(req, "") : response({ ok: true });
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return failure("Confira os dados informados.");
    return failure("Serviço de contas indisponível. Tente novamente.", 503);
  }
}
