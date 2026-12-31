import "server-only";
import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { z } from "zod";
import { get, putSummary, summaries, removeRecord } from "./db";
import {
  MB,
  checkSize,
  directSize,
  maxSize,
  partSize,
  type UploadField,
} from "./upload-limits";

const kind = "upload_chunk";
const transferKey = z.string().regex(/^[a-f0-9]{64}$/);
const sizeSchema = z.number().int().gt(directSize).max(maxSize.file);
const complete = z
  .object({
    key: transferKey,
    name: z.string().min(1).max(255),
    type: z.string().max(255),
    size: sizeSchema,
  })
  .strict();
const part = z
  .object({
    key: transferKey,
    field: z.enum(["file", "audio"]),
    index: z.number().int().min(0).max(4),
    size: sizeSchema,
  })
  .strict();
type Meta = {
  id: string;
  upload: string;
  field: UploadField;
  size: number;
  index: number;
  started: number;
};
type Chunk = { meta: Meta; iv: string; tag: string; content: string };
const idFor = (key: string) => createHash("sha256").update(key).digest("hex");
function associated(workspace: string, m: Meta) {
  return Buffer.from(
    JSON.stringify([workspace, m.upload, m.field, m.size, m.index, m.started]),
  );
}
function encrypt(
  workspace: string,
  key: string,
  meta: Meta,
  bytes: Buffer,
): Chunk {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  cipher.setAAD(associated(workspace, meta));
  const content = Buffer.concat([
    cipher.update(bytes),
    cipher.final(),
  ]).toString("base64");
  return {
    meta,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    content,
  };
}
function decrypt(workspace: string, key: string, m: Meta, row: Chunk) {
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(key, "hex"),
      Buffer.from(row.iv, "base64"),
    );
    decipher.setAAD(associated(workspace, m));
    decipher.setAuthTag(Buffer.from(row.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(row.content, "base64")),
      decipher.final(),
    ]);
  } catch {
    throw Error("Falha ao conferir a integridade do envio. Reenvie o arquivo.");
  }
}

// Bound both streamed and explicitly sized requests before parsing FormData.
// The extra bytes are for the browser-generated multipart envelope.
async function body(req: Request, limit: number) {
  if (!req.body || Number(req.headers.get("content-length")) > limit)
    throw Error("Tamanho do envio inválido.");
  const reader = req.body.getReader();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    void reader.cancel().catch(() => {});
  }, 30000);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (expired) throw Error("Tempo de envio excedido.");
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw Error("Tamanho do envio inválido.");
      }
      chunks.push(value);
    }
    return new Response(Buffer.concat(chunks), {
      headers: { "Content-Type": req.headers.get("content-type") ?? "" },
    });
  } finally {
    clearTimeout(timer);
  }
}

const locks = new Set<string>();
export const uploadBusy = (workspace: string) => locks.has(workspace);
async function exclusive<T>(workspace: string, work: () => Promise<T>) {
  if (uploadBusy(workspace))
    throw Error("Já existe um envio em andamento. Tente novamente.");
  locks.add(workspace);
  try {
    return await work();
  } finally {
    locks.delete(workspace);
  }
}
const asJson = (req: Request) =>
  req.headers.get("content-type")?.split(";")[0] === "application/json";
function validate(file: FormDataEntryValue | null, field: UploadField) {
  if (!(file instanceof File))
    throw Error(field === "file" ? "Selecione um arquivo." : "Áudio ausente.");
  checkSize(field, file.size);
  if (
    field === "audio" &&
    !/^audio\/(webm|mp4|ogg|wav|mpeg)$/i.test(file.type.split(";")[0])
  )
    throw Error("Formato de áudio inválido.");
  return file;
}

export function createUploads(
  store = { get, putSummary, summaries, removeRecord },
) {
  async function clean(workspace: string, rows: Meta[]) {
    await Promise.all(
      rows.map((m) => store.removeRecord(workspace, kind, m.id)),
    );
  }
  async function pending(workspace: string) {
    const rows = await store.summaries<Chunk, Meta>(
      workspace,
      kind,
      (row) => row.meta,
    );
    const cutoff = Date.now() - 3600000;
    await clean(
      workspace,
      rows.filter((m) => m.started <= cutoff),
    );
    return rows.filter((m) => m.started > cutoff);
  }
  async function saveUploadPart(req: Request, workspace: string) {
    return exclusive(workspace, async () => {
      if (asJson(req)) {
        const { abort } = z
          .object({ abort: transferKey })
          .strict()
          .parse(await (await body(req, 1024)).json());
        await clean(
          workspace,
          (await pending(workspace)).filter((m) => m.upload === idFor(abort)),
        );
        return { ok: true };
      }
      const form = await (await body(req, partSize + 16_384)).formData();
      const { field, key, size, index } = part.parse({
        key: form.get("key"),
        field: form.get("field"),
        size: Number(form.get("size")),
        index: form.has("index") ? Number(form.get("index")) : undefined,
      });
      checkSize(field, size);
      const chunk = form.get("chunk");
      if (
        !(chunk instanceof File) ||
        !chunk.size ||
        chunk.size !== Math.min(partSize, size - index * partSize)
      )
        throw Error("Tamanho da parte inválido.");
      const upload = idFor(key);
      const rows = await pending(workspace);
      const matching = rows.filter((m) => m.upload === upload);
      if (
        index !== matching.length ||
        matching.some((m) => m.size !== size || m.field !== field)
      )
        throw Error(
          "Partes fora de ordem ou incompatíveis. Reenvie o arquivo.",
        );
      if (!index) {
        // Count the declared size up front so a pending file retains room to finish.
        const files = rows.filter((m) => m.index === 0);
        if (
          files.length >= 2 ||
          files.reduce((n, m) => n + m.size, size) > 20 * MB
        )
          throw Error(
            "Limite de dois envios e 20 MB pendentes. Conclua um envio ou aguarde a expiração em uma hora.",
          );
      }
      const meta: Meta = {
        id: upload + "-" + index,
        upload,
        field,
        size,
        index,
        started: matching[0]?.started ?? Date.now(),
      };
      const encrypted = encrypt(
        workspace,
        key,
        meta,
        Buffer.from(await chunk.arrayBuffer()),
      );
      await store.putSummary(workspace, kind, meta.id, encrypted, meta);
      return { ok: true };
    });
  }
  async function readUpload(
    req: Request,
    workspace: string,
    field: UploadField,
  ) {
    return exclusive(workspace, async () => {
      if (!asJson(req)) {
        // Continue accepting existing clients on servers with higher request limits.
        const form = await (
          await body(req, maxSize[field] + 16_384)
        ).formData();
        return validate(form.get(field), field);
      }
      const { key, name, size, type } = complete.parse(
        await (await body(req, 4096)).json(),
      );
      checkSize(field, size);
      const rows = (await pending(workspace))
        .filter((m) => m.upload === idFor(key))
        .sort((a, b) => a.index - b.index);
      if (
        rows.length !== Math.ceil(size / partSize) ||
        rows.some(
          (m, i) => m.index !== i || m.field !== field || m.size !== size,
        )
      )
        throw Error("Envio incompleto ou expirado. Reenvie o arquivo.");
      try {
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        for (const meta of rows) {
          const row = await store.get<Chunk>(workspace, kind, meta.id);
          if (!row) throw Error("Parte indisponível. Reenvie o arquivo.");
          chunks.push(decrypt(workspace, key, meta, row));
        }
        const file = new File(chunks, name, { type });
        if (file.size !== size)
          throw Error("Arquivo incompleto. Reenvie o arquivo.");
        return validate(file, field);
      } finally {
        await clean(workspace, rows);
      }
    });
  }
  return { saveUploadPart, readUpload };
}
export const { saveUploadPart, readUpload } = createUploads();
