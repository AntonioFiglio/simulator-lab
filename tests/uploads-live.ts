// Requires an isolated local Supabase with the Simula schema. No provider calls.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { put, remove, summaries } from "../apps/web/lib/db";
import { uploadFile } from "../apps/web/lib/upload-client";
import { readUpload, saveUploadPart } from "../apps/web/lib/uploads";
import { parseFile } from "../packages/ingestion";

async function main() {
  if (
    process.env.SIMULA_LOCAL_SUPABASE !== "true" ||
    new URL(process.env.SUPABASE_URL ?? "").origin !== "http://127.0.0.1:57451"
  )
    throw Error("Use apenas o Supabase local isolado.");
  const workspace = randomBytes(32).toString("hex");
  const other = randomBytes(32).toString("hex");
  const original = globalThis.fetch;
  const pending = () => summaries(workspace, "upload_chunk", () => null);
  const parts: string[] = [];
  try {
    await put(workspace, "workspace", "info", { name: "Teste de arquivos" });
    const csv = new File(
      [
        "order_id,purchased_at,product,unit_price,quantity,notes\n",
        ...Array.from(
          { length: 5000 },
          (_, i) => i + ",2026-01-01,Item,19.99,1," + "a".repeat(1024) + "\n",
        ),
      ],
      "teste.csv",
      { type: "text/csv" },
    );
    const audio = new File(
      [new Uint8Array(5 * 1024 * 1024).fill(83)],
      "voz.webm",
      { type: "audio/webm" },
    );
    // Exercise the same FormData, headers, streaming and persistence as the
    // application. Only the final simulated audio bytes are checked locally.
    globalThis.fetch = async (path, init) => {
      if (typeof path !== "string" || !path.startsWith("/api/"))
        return original(path, init);
      const req = new Request("http://localhost" + path, init);
      assert.ok(
        (await req.clone().arrayBuffer()).byteLength < 4.5 * 1024 * 1024,
      );
      if (path === "/api/uploads/part") {
        const result = await saveUploadPart(req, workspace);
        parts.push(path);
        assert.equal((await pending()).length, parts.length);
        return Response.json(result);
      }
      const field = path === "/api/offer/transcribe" ? "audio" : "file";
      await assert.rejects(readUpload(req.clone(), other, field));
      const file = await readUpload(req, workspace, field);
      assert.equal((await pending()).length, 0);
      const raw = Buffer.from(await file.arrayBuffer());
      assert.ok(
        raw.equals(
          Buffer.from(await (field === "file" ? csv : audio).arrayBuffer()),
        ),
      );
      if (field === "file") {
        const parsed = await parseFile(raw, file.name);
        assert.equal(parsed.length, 5000);
        assert.equal(parsed.at(-1)?.order_id, "4999");
      }
      return Response.json({ size: file.size });
    };
    for (const [field, file] of [
      ["file", csv],
      ["audio", audio],
    ] as const) {
      assert.ok(file.size > 4.5 * 1024 * 1024);
      parts.length = 0;
      const result = await uploadFile<{ size: number }>(field, file);
      assert.equal(result.size, file.size);
      assert.equal(parts.length, 3);
      console.log(field, "OK", result.size, "bytes");
    }
  } finally {
    globalThis.fetch = original;
    await remove(workspace);
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
