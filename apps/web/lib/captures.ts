import "server-only";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { get } from "./db";
import type { TrialRun } from "@packages/agent-runtime";
import { artifactRoot } from "../../../services/agents/artifacts";

export async function capture(workspace: string, id: string, step: string) {
  const unavailable = () =>
    NextResponse.json({ error: "Captura indisponível." }, { status: 404 });
  if (
    !z.string().uuid().safeParse(id).success ||
    !/^(?:[1-9]|1\d|20)$/.test(step)
  )
    return unavailable();
  const trial = await get<TrialRun>(workspace, "agent_trial", id);
  const filename = id + "-" + step + ".png";
  if (
    !trial?.events.some(
      (e) => e.step === Number(step) && e.screenshot === filename,
    )
  )
    return unavailable();
  const root = artifactRoot();
  const bytes = await readFile(resolve(root, id, filename)).catch(() =>
    readFile(resolve(root, filename)).catch(() => undefined),
  );
  if (!bytes) return unavailable();
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": 'inline; filename="evidencia.png"',
    },
  });
}
