import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { Study } from "../../../packages/studies";
import {
  enroll,
  issueKey,
  nextSlots,
  validationCommand,
  validationState,
  type ValidationEvent,
} from "../../../packages/validation";
import { get } from "./db";
import { decodeRecord, encodeRecord } from "./storage-codec";
import { storageFailure, supabaseAdmin } from "./supabase";

type Storage = {
  study: (workspace: string, id: string) => Promise<Study | undefined>;
  read: (workspace: string, studyId: string) => Promise<ValidationEvent[]>;
  insert: (workspace: string, id: string, event: ValidationEvent) => Promise<boolean>;
};
const storage: Storage = {
  study: (workspace, id) => get<Study>(workspace, "study", id),
  async read(workspace, studyId) {
    // Fixed set of keys, at most 14 rows. The ID is validated as a UUID.
    const { data, error } = await supabaseAdmin()
      .from("simula_records")
      .select("data")
      .eq("workspace", workspace)
      .eq("kind", "validation")
      .like("id", studyId + ":%")
      .limit(14);
    if (error) storageFailure(error);
    return (data ?? []).map((row) => decodeRecord<ValidationEvent>(row.data));
  },
  async insert(workspace, id, event) {
    // A concurrent submit can never replace a frozen protocol or a coded session.
    const { error } = await supabaseAdmin()
      .from("simula_records")
      .insert({ workspace, kind: "validation", id, data: encodeRecord(event) });
    if (error?.code === "23505") return false;
    if (error) storageFailure(error);
    return true;
  },
};

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export function makeValidationHandler(store: Storage, draw: (max: number) => number = randomInt) {
  return async (req: NextRequest, workspace: string, path: string[]) => {
    const route = z.tuple([z.string().uuid()]).safeParse(path);
    if (!route.success || process.env.SIMULA_STUDIES_DISABLED === "true")
      return json({ error: "Estudo indisponível." }, 404);
    const [id] = route.data;
    const study = await store.study(workspace, id);
    if (!study) return json({ error: "Estudo indisponível." }, 404);
    const load = async () => validationState(study, await store.read(workspace, id));
    const state = await load();
    if (req.method === "GET") return json(state);
    if (req.method !== "POST") return json({ error: "Método indisponível." }, 405);
    if (!state.eligible) return json({ error: "Use três perfis e duas alternativas." }, 400);
    const parsed = validationCommand.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return json(
        {
          error: "Confira os valores, os limites e os códigos de etapa e tipo. Elimine repetições.",
        },
        400,
      );
    const cmd = parsed.data;
    const savedAt = new Date().toISOString();
    let event: ValidationEvent;
    let key: string;
    if (cmd.action === "register") {
      if (state.protocol) return json({ error: "Protocolo já registrado." }, 409);
      key = "protocol";
      event = {
        ...cmd,
        savedAt,
        studyId: id,
        registrationId: randomUUID(),
        version: "exploration-v1",
        question: study.input.question,
        criteria: study.input.criteria,
        studyVersion: study.result.version,
        slots: enroll(study, draw),
      };
    } else {
      const p = state.protocol;
      if (!p || p.registrationId !== cmd.registrationId)
        return json({ error: "Registre o protocolo antes das sessões." }, 409);
      if (cmd.action === "observe") {
        key = cmd.slot;
        if (!nextSlots(p.slots, state.observations).some((s) => s.id === key))
          return json({ error: "Use a próxima sessão sorteada para o perfil." }, 409);
      } else {
        key = "followup";
        if (!state.report)
          return json({ error: "Conclua as 12 sessões antes do acompanhamento." }, 409);
        const decisions = cmd.decisions.map((d) => issueKey(d.issue));
        const confirmed = state.report.confirmed;
        if (
          confirmed.length !== decisions.length ||
          !confirmed.every((i) => decisions.includes(issueKey(i)))
        )
          return json({ error: "Informe uma decisão para cada alerta confirmado." }, 400);
      }
      event = { ...cmd, savedAt };
    }
    if (!(await store.insert(workspace, id + ":" + key, event)))
      return json({ error: "Registro já salvo. Atualize a página para consultar." }, 409);
    return json(await load());
  };
}

export const handleValidation = makeValidationHandler(storage);
