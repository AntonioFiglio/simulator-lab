import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { supabaseAdmin } from "../apps/web/lib/supabase";

export const local = "http://127.0.0.1:57451";
const mailbox = "http://127.0.0.1:57454/api/v1";
const mails: string[] = [];
export function ensureLocal() {
  if (process.env.SUPABASE_URL !== local || process.env.SIMULA_LOCAL_SUPABASE !== "true" ||
      process.env.SIMULA_ACCOUNTS !== "true" || !process.env.SUPABASE_ANON_KEY)
    throw Error("Execute somente no Supabase local de lançamento com SIMULA_ACCOUNTS=true.");
}
export async function mail(email: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const page = await (await fetch(mailbox + "/messages")).json();
    const msg = page.messages.find((m: {ID:string; To: {Address: string}[]}) => !mails.includes(m.ID) && m.To.some(t => t.Address === email));
    if (msg) {
      mails.push(msg.ID);
      const body = await (await fetch(mailbox + "/message/" + msg.ID)).json();
      const link = body.HTML.match(/href="([^"]+auth\/v1\/verify[^"]+)"/)?.[1];
      if (link) return link.replaceAll("&amp;", "&");
      throw Error("Template local sem link.");
    }
    await sleep(100);
  }
  throw Error("Mensagem ausente no Mailpit local.");
}
export async function cleanup(addresses:string[], userIds = new Set<string>()) {
    const {data} = await supabaseAdmin().auth.admin.listUsers({ perPage: 1000 });
    for (const user of data.users) if(user.email && addresses.includes(user.email)) userIds.add(user.id);
    for (const id of userIds) assert.ok(!(await supabaseAdmin().auth.admin.deleteUser(id)).error);
    if (mails.length) await fetch(mailbox + "/messages", {
      method:"DELETE", headers:{"Content-Type":"application/json"}, body: JSON.stringify({IDs:mails}),
    });
}
