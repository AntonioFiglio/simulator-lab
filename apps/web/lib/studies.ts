import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { NextRequest } from "next/server";
import {summarizeStudy} from "./summaries";
import { get, summaries, putSummary } from "./db";
import type { Dataset } from "@packages/contracts";
import {
  evaluateStudy,
  profilesFromDataset,
  studySchema,
  type Study,
} from "@packages/studies";

const uuid = z.string().uuid();
const review = z
  .object({
    input: studySchema,
    reviewed: z.literal(true),
    parentId: uuid.optional(),
  })
  .strict();
const segmentRequest = z
  .object({
    datasetId: z.union([uuid, z.literal("preset-demo-v1")]),
    category: z.string().trim().min(1).max(100),
    criteria: z.array(z.string().max(100)).min(1).max(12),
  })
  .strict();

export async function studies(
  req: NextRequest,
  workspace: string,
  path: string[],
) {
  if (process.env.SIMULA_STUDIES_DISABLED === "true" && req.method !== "GET")
    throw Error("Estudos em modo de leitura.");
  if (path.length === 1 && path[0] === "profiles" && req.method === "POST") {
    const body = segmentRequest.parse(await req.json());
    const data = await get<Dataset>(workspace, "dataset", body.datasetId);
    if (!data) throw Error("Base indisponível.");
    return profilesFromDataset(data, body.category, body.criteria);
  }
  if (!path.length && req.method === "POST") {
    const { input, parentId } = review.parse(await req.json());
    if (parentId && !(await get(workspace, "study", parentId)))
      throw Error("Estudo de origem indisponível.");
    const study: Study = {
      id: randomUUID(),
      parentId,
      createdAt: new Date().toISOString(),
      input,
      result: evaluateStudy(input),
    };
    await putSummary(workspace, "study", study.id, study, summarizeStudy(study));
    return study;
  }
  if (path.length === 1 && req.method === "GET") {
    const study = await get<Study>(workspace, "study", uuid.parse(path[0]));
    if (!study) throw Error("Estudo indisponível.");
    return study;
  }
  if (!path.length && req.method === "GET") {
    return (await summaries(workspace,"study",summarizeStudy)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  throw Error("Use uma cópia para revisar o estudo.");
}
