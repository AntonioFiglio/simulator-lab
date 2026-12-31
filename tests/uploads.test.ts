import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { randomBytes } from "node:crypto";
import { createUploads, uploadBusy } from "../apps/web/lib/uploads";
import { uploadFile } from "../apps/web/lib/upload-client";
const MB = 1024 * 1024;
const url = "http://localhost/api/";
function storage() {
  const rows = new Map<string, { data: unknown; summary: unknown }>();
  const index = (w: string, k: string, id: string) => [w, k, id].join("/");
  return {
    rows,
    async get<T>(w: string, k: string, id: string) {
      return rows.get(index(w, k, id))?.data as T | undefined;
    },
    async summaries<T, S>(w: string, k: string, _compute: (v: T) => S) {
      return [...rows]
        .filter(([key]) => key.startsWith(index(w, k, "")))
        .map(([, row]) => row.summary as S);
    },
    async putSummary<T, S>(w: string, k: string, id: string, d: T, s: S) {
      rows.set(index(w, k, id), { data: d, summary: s });
    },
    async removeRecord(w: string, k: string, id: string) {
      rows.delete(index(w, k, id));
    },
  };
}
function request(body: FormData | object) {
  return new Request(url, {
    method: "POST",
    body: body instanceof FormData ? body : JSON.stringify(body),
    headers:
      body instanceof FormData ? {} : { "Content-Type": "application/json" },
  });
}
function payload(
  key = randomBytes(32).toString("hex"),
  index = 0,
  field = "file",
  size = 5 * MB,
  bytes = Math.min(2 * MB, size - index * 2 * MB),
) {
  const part = new FormData();
  part.set("chunk", new Blob([new Uint8Array(bytes).fill(65)]));
  for (const [k, v] of Object.entries({ key, field, index, size }))
    part.set(k, String(v));
  return part;
}
function bridge(t: TestContext) {
  const db = storage();
  const { saveUploadPart, readUpload } = createUploads(db);
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, opts: RequestInit) => {
      requests.push(path);
      const req = new Request("http://localhost" + path, opts);
      assert.ok((await req.clone().arrayBuffer()).byteLength < 4.5 * MB);
      if (path === "/api/uploads/part")
        return Response.json(await saveUploadPart(req, "a"));
      const file = await readUpload(
        req,
        "a",
        path === "/api/offer/transcribe" ? "audio" : "file",
      );
      return Response.json({
        name: file.name,
        size: file.size,
        type: file.type,
        last: await file.slice(-1).text(),
      });
    },
  );
  return { db, requests };
}
test("direct form up to 4 MiB and split import/audio exceed the request cap only after reassembly", async (t) => {
  const { db, requests } = bridge(t);
  for (const [field, size] of [
    ["file", 4 * MB],
    ["file", 10 * MB],
    ["audio", 8 * MB],
  ] as const) {
    const file = new File(
      [new Uint8Array(size - 1), "z"],
      field === "file" ? "dados.csv" : "fala.webm",
      { type: field === "file" ? "text/csv" : "audio/webm" },
    );
    const response = await uploadFile(field, file);
    assert.deepEqual(response, {
      size,
      type: file.type,
      name: file.name,
      last: "z",
    });
    assert.equal(db.rows.size, 0);
  }
  assert.equal(requests.filter((p) => p.endsWith("/part")).length, 9);
  assert.equal(requests.length, 12);
  await assert.rejects(
    uploadFile(
      "audio",
      new File([new Uint8Array(8 * MB + 1)], "a.ogg", { type: "audio/ogg" }),
    ),
    /8 MB/,
  );
  await assert.rejects(
    uploadFile("file", new File([new Uint8Array(10 * MB + 1)], "a.csv")),
    /10 MB/,
  );
  assert.equal(requests.length, 12);
});
test("encrypted uploads refuse missing, misplaced and repeated parts, cross-workspace reads, mutation and replay", async () => {
  const key = randomBytes(32).toString("hex");
  const db = storage(),
    { saveUploadPart, readUpload } = createUploads(db);
  const body = { key, size: 5 * MB, name: "dados.csv", type: "text/csv" };
  await assert.rejects(saveUploadPart(request(payload(key, 1)), "a"));
  await saveUploadPart(request(payload(key)), "a");
  assert.ok(!JSON.stringify([...db.rows]).includes(key));
  assert.ok(!JSON.stringify([...db.rows]).includes("QUFBQUFBQUFB"));
  await assert.rejects(saveUploadPart(request(payload(key)), "a"));
  await assert.rejects(saveUploadPart(request(payload(key, 1, "audio")), "a"));
  await assert.rejects(
    saveUploadPart(request(payload(key, 1, "file", 6 * MB)), "a"),
  );
  await assert.rejects(readUpload(request(body), "a", "file"));
  for (const i of [1, 2]) await saveUploadPart(request(payload(key, i)), "a");
  await assert.rejects(readUpload(request(body), "b", "file"));
  await assert.rejects(
    readUpload(
      request({ ...body, name: "fala.webm", type: "audio/webm" }),
      "a",
      "audio",
    ),
  );
  assert.equal((await readUpload(request(body), "a", "file")).size, 5 * MB);
  await assert.rejects(readUpload(request(body), "a", "file"));
  assert.equal(db.rows.size, 0);
  assert.equal(uploadBusy("a"), false);
});
test("part sizes, pending file quota, cancellation and expiry are enforced server-side", async (t) => {
  const db = storage(),
    { saveUploadPart, readUpload } = createUploads(db);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const keys = [0, 1, 2].map(() => randomBytes(32).toString("hex"));
  for (const form of [
    payload(keys[0], 0, "file", 11 * MB),
    payload(keys[0], 0, "audio", 9 * MB),
    payload(keys[0], 0, "file", 5 * MB, 2 * MB + 1),
    payload(keys[0], 0, "file", 5 * MB, 10),
  ])
    await assert.rejects(saveUploadPart(request(form), "a"));
  assert.equal(db.rows.size, 0);
  for (const key of keys.slice(0, 2))
    await saveUploadPart(request(payload(key)), "a");
  await assert.rejects(saveUploadPart(request(payload(keys[2])), "a"));
  await saveUploadPart(request({ abort: keys[1] }), "a");
  assert.equal(db.rows.size, 1);
  await saveUploadPart(request(payload(keys[2])), "a");
  now += 3600001;
  await assert.rejects(
    readUpload(
      request({
        key: keys[0],
        size: 5 * MB,
        name: "dados.csv",
        type: "text/csv",
      }),
      "a",
      "file",
    ),
  );
  assert.equal(db.rows.size, 0);
});

test("corrupt content cannot be imported and its parts are discarded", async () => {
  const key = randomBytes(32).toString("hex");
  const db = storage(),
    { saveUploadPart, readUpload } = createUploads(db);
  for (const i of [0, 1, 2])
    await saveUploadPart(request(payload(key, i)), "a");
  const [first] = db.rows.values();
  (first.data as { content: string }).content = "invalid";
  await assert.rejects(
    readUpload(
      request({ key, size: 5 * MB, name: "dados.csv", type: "text/csv" }),
      "a",
      "file",
    ),
    /integridade/,
  );
  assert.equal(db.rows.size, 0);
});
test("stream cap works without content-length and simultaneous writes in a workspace are rejected", async () => {
  const db = storage(),
    { saveUploadPart } = createUploads(db);
  const req = request(payload(undefined, 0, "file", 5 * MB, 3 * MB));
  assert.equal(req.headers.get("content-length"), null);
  await assert.rejects(saveUploadPart(req, "a"), /Tamanho/);
  const pending = saveUploadPart(request(payload()), "a");
  assert.equal(uploadBusy("a"), true);
  await assert.rejects(saveUploadPart(request(payload()), "a"), /andamento/);
  await pending;
  assert.equal(uploadBusy("a"), false);
});
test("an interrupted client requests cleanup and never asks for a preview", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/uploads/part");
      if (init.body instanceof FormData) {
        calls.push(String(init.body.get("index")));
        if (calls.length === 2)
          return Response.json({ error: "Erro no envio" }, { status: 400 });
      } else calls.push(Object.keys(JSON.parse(String(init.body)))[0]);
      return Response.json({ ok: true });
    },
  );
  await assert.rejects(
    uploadFile("file", new File([new Uint8Array(5 * MB)], "a.csv")),
    /Erro no envio/,
  );
  assert.deepEqual(calls, ["0", "1", "abort"]);
});

test("scope stays bound to the originating tab throughout split upload and abort", async (t) => {
  const { setWorkspaceScope } =
    await import("../apps/web/lib/workspace-client");
  setWorkspaceScope("original");
  t.after(() => setWorkspaceScope());
  const sent: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_path: string, init: RequestInit) => {
      sent.push(new Headers(init.headers).get("X-Simula-Scope") ?? "");
      setWorkspaceScope("switched");
      return sent.length === 1
        ? Response.json({ ok: true })
        : Response.json(
            { code: "workspace_changed", error: "Atualize a página." },
            { status: 409 },
          );
    },
  );
  await assert.rejects(
    uploadFile("file", new File([new Uint8Array(5 * MB)], "grande.csv")),
    /Atualize/,
  );
  assert.deepEqual(sent, ["original", "original", "original"]);
});
