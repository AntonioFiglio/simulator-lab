import { uploadFile } from "../apps/web/lib/upload-client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { summaries } from "../apps/web/lib/db";
async function main() {
  assert.equal(process.env.SIMULA_LOCAL_SUPABASE, "true");
  assert.equal(process.env.SUPABASE_URL, "http://127.0.0.1:57451");
  const root = "http://127.0.0.1:3007/api/";
  const source = globalThis.fetch;
  const start = await source(root + "session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Limites locais" }),
  });
  assert.equal(start.status, 200);
  const cookie = start.headers.get("set-cookie")!.split(";")[0];
  const ws = createHash("sha256").update(cookie.split("=")[1]).digest("hex");
  const call = async (path: string, body?: unknown) => {
    const res = await source(root + path, {
      method: body ? "POST" : "GET",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    assert.equal(res.status, 200, data.error ?? path);
    return data;
  };
  try {
    const state = await call("state");
    assert.equal(state.aiConfigured, false);
    assert.equal(state.workspace.name, "Limites locais");
    let parts = 0;
    globalThis.fetch = async (url, opts) => {
      if (typeof url !== "string" || !url.startsWith("/api/"))
        return source(url, opts);
      const h = new Headers(opts?.headers);
      h.set("Cookie", cookie);
      const res = await source(new URL(url, root), { ...opts, headers: h });
      if (res.status === 200 && url.endsWith("/part")) parts++;
      return res;
    };
    const header =
      "customer_id,order_id,purchased_at,product,quantity,unit_price,notes\n";
    const max = 10 * 1024 * 1024;
    const rows = Array.from(
      { length: 50000 },
      (_, i) => (i % 1000) + "," + i + ",2026-01-01,Item,1,19.99,",
    );
    const left =
      max - header.length - rows.reduce((s, r) => s + r.length + 1, 0);
    const csv = new File(
      [
        header +
          rows
            .map(
              (r, i) =>
                r +
                "x".repeat(
                  Math.floor(left / 50000) + (i < left % 50000 ? 1 : 0),
                ) +
                "\n",
            )
            .join(""),
      ],
      "limites.csv",
      { type: "text/csv" },
    );
    assert.equal(csv.size, max);
    const info = await uploadFile<any>("file", csv);
    assert.equal(info.total, 50000);
    assert.equal(parts, 5);
    console.log("Validated", csv.size, "bytes in", parts, "parts");
    const { id } = await call("import/confirm", {
      id: info.id,
      locale: "en-US",
      mapping: Object.fromEntries(
        info.columns.slice(0, 6).map((k: string) => [k, k]),
      ),
    });
    const fresh = await call("state");
    assert.equal(fresh.datasets[0].quality.accepted, 50000);
    const page = await call("customers?dataset=" + id + "&offset=950");
    assert.equal(page.total, 1000);
    assert.equal(page.profiles.length, 50);
    const person = await call(
      "customer?dataset=" + id + "&id=" + page.profiles[0].id,
    );
    assert.equal(person.history.length, 50);
    console.log("PASS 50k rows, 1000 profiles, last page, 50 history entries");
    parts = 0;
    const audio = new File(
      [new Uint8Array(8 * 1024 * 1024)],
      "synthetic.webm",
      { type: "audio/webm" },
    );
    await assert.rejects(
      uploadFile("audio", audio),
      /Configure OPENAI_API_KEY/,
    );
    assert.equal(parts, 4);
    assert.equal((await summaries(ws, "upload_chunk", () => null)).length, 0);
    console.log(
      "PASS 8 MiB synthetic bytes, 4 parts, cleanup and provider disabled",
    );
  } finally {
    globalThis.fetch = source;
    await call("privacy/delete", {});
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
