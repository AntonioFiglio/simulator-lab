import { handleAccounts, resolveAccess } from "@/lib/accounts";
import { isQueueEnabled, queueBusy, enqueueSimulation, cancelSimulation } from "../../../../../services/queue";
import { studies } from "@/lib/studies";
import { handleOfferChat, offerChatBusy } from "@/lib/offer-chat";
import { assertEngineVersion } from "../../../../../packages/simulation-core/version";
import {saveUploadPart, readUpload, uploadBusy} from "@/lib/uploads";
import { handleValidation } from "@/lib/validation";
import { capture } from "@/lib/captures";
import type { TrialRun } from "@packages/agent-runtime";
import { handleAgentAccess, agentsBusy, trialActive, removeTrialArtifacts, handleAgents } from "../../../../../services/agents/api";
import { NextRequest, NextResponse, after } from "next/server";
import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import { z } from "zod";
import { summarizeDataset, exportSimulation } from "@/lib/summaries";
import { get, put, list, remove, putSummary, summaries, removeRecord } from "@/lib/db";
import { StorageError } from "@/lib/supabase";
import { parseFile, normalize, type RawRow } from "@packages/ingestion";
import { profileDataset, segmentDefinitions } from "@packages/profiling";
import {
  calculateFinancial,
  financialSchema,
  discountedPrice, increasedCost, moneyAmount,
  provisionalRule,
} from "@packages/financial-engine";
import { understandOffer, offerSchema } from "@packages/offer-understanding";
import { engineVersion } from "@packages/simulation-core";
import {
  runSimulation,
  readBatch,
  workspaceBusy,
} from "../../../../../services/workers/simulation";
import { demoDataset } from "@/lib/demo";
import type {
  Dataset,
  OfferSpec,
  Simulation,
  FinancialAnalysis,
  CustomerDecision,
} from "@packages/contracts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
async function handle(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  try {
    const path = (await context.params).path;
    const action = path.join("/");
    if (req.method !== "GET") {
      const origin = req.headers.get("origin");
      if (origin && new URL(origin).host !== req.headers.get("host"))
        return NextResponse.json(
          { error: "Origem não permitida." },
          { status: 403 },
        );
      if (Number(req.headers.get("content-length") ?? 0) > 12 * 1024 * 1024)
        throw Error("Limite de upload excedido.");
    }
    if (path[0] === "agents" && req.headers.has("authorization")) return await handleAgentAccess(req,path.slice(1));
    if (path[0] === "accounts") return await handleAccounts(req,path.slice(1));
    if (action === "session" && req.method === "POST") {
      const body = await req.json();
      const token = randomBytes(32).toString("hex");
      const workspace = digest(token);
      await put(workspace, "workspace", "info", {
        name: String(body.name ?? "Meu laboratório").slice(0, 80),
        createdAt: new Date().toISOString(),
        role: "owner",
      });
      const res = NextResponse.json({ ok: true });
      res.cookies.set("simula_session", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: req.nextUrl.protocol === "https:",
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      });
      return res;
    }
    const access = await resolveAccess(req, action);
    if (access instanceof NextResponse) return access;
    const {workspace, role, info} = access;
    const json = (v: unknown) =>
      NextResponse.json(v, {
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    if (path[0] === "validation" && process.env.SIMULA_STUDIES_DISABLED !== "true")
      return await handleValidation(req, workspace, path.slice(1));
    if (path[0] === "studies") return json(await studies(req,workspace,path.slice(1)));
    if (path[0] === "agents" && path[2] === "capture" && path.length === 4 && req.method === "GET")
      return await capture(workspace,path[1],path[3]);
    if (path[0] === "agents")
      return await handleAgents(req, workspace, path.slice(1));
    if (action === "offer/chat" || action === "offer/transcribe")
      return json(await handleOfferChat(req, workspace, action));
    if (action === "state") {
      const datasets = role === "viewer" ? [] : (await summaries(workspace,"dataset",summarizeDataset)).sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt),
      );
      return json({
        workspace: { ...info, role, scope: access.scope },
        queueEnabled: isQueueEnabled(),
        studiesEnabled: process.env.SIMULA_STUDIES_DISABLED !== "true",
        datasets,
        offers: role === "viewer" ? [] : await list<OfferSpec>(workspace, "offer"),
        simulations: await list<Simulation>(workspace, "simulation"),
        financials: role === "viewer" ? [] : await list<FinancialAnalysis>(workspace, "financial"),
        segmentDefinitions,
        aiConfigured: !!process.env.OPENAI_API_KEY,
      });
    }
    if (action === "financial" && req.method === "POST") {
      const body = await req.json();
      const input = financialSchema.parse(body);
      const simulationId = z.string().uuid().optional().parse(body.simulationId);
      if (simulationId && !await get<Simulation>(workspace, "simulation", simulationId))
        throw Error("Simulação não encontrada neste workspace.");
      const result: FinancialAnalysis = {
        id: randomUUID(),
        simulationId,
        input,
        scenarios: calculateFinancial(input),
        ruleVersion: provisionalRule.version,
        official: provisionalRule.official,
        createdAt: new Date().toISOString(),
      };
      await put(workspace, "financial", result.id, result);
      return json(result);
    }
    if(action==="uploads/part" && req.method==="POST") return json(await saveUploadPart(req,workspace));
    if (action === "import/preview" && req.method === "POST") {
      const file = await readUpload(req,workspace,"file");
      const rows = await parseFile(
        Buffer.from(await file.arrayBuffer()),
        file.name,
      );
      const id = randomUUID();
      await put(workspace, "upload", id, {
        rows,
        name: file.name,
        createdAt: Date.now(),
      });
      return json({
        id,
        name: file.name,
        columns: Object.keys(rows[0]),
        preview: rows.slice(0, 8),
        total: rows.length,
      });
    }
    if (action === "import/confirm" && req.method === "POST") {
      const body = z
        .object({
          id: z.string().uuid(),
          mapping: z.record(z.string(), z.string()),
          locale: z.enum(["pt-BR", "en-US"]),
          confirmAmbiguous: z.boolean().optional(),
        })
        .parse(await req.json());
      const upload = await get<{
        rows: RawRow[];
        name: string;
        createdAt: number;
      }>(workspace, "upload", body.id);
      if (!upload || Date.now() - upload.createdAt > 3600000)
        throw Error("Prévia expirada. Envie o arquivo novamente.");
      const dataset = profileDataset(
        normalize(
          upload.rows,
          body.mapping,
          body.locale,
          workspace,
          upload.name,
          body.confirmAmbiguous,
        ),
      );
      await putSummary(workspace,"dataset",dataset.id,dataset,summarizeDataset(dataset));
      await removeRecord(workspace, "upload",body.id);
      return json({ id: dataset.id });
    }
    if (action === "preset" && req.method === "POST") {
      const existing = await summaries(workspace, "dataset",summarizeDataset);
      if (existing.length || info.name.trim() !== "Meu laboratório")
        return json({ created: false });
      const dataset = demoDataset(workspace);
      // A fixed ID keeps repeated initialization requests from creating extra bases.
      dataset.id = "preset-demo-v1";
      await putSummary(workspace,"dataset",dataset.id,dataset,summarizeDataset(dataset));
      return json({ created: true, id: dataset.id });
    }
    if (action === "demo" && req.method === "POST") {
      const dataset = demoDataset(workspace);
      await putSummary(workspace,"dataset",dataset.id,dataset,summarizeDataset(dataset));
      return json({ id: dataset.id });
    }
    if (action === "customers") {
      const id = req.nextUrl.searchParams.get("dataset") ?? "";
      const d = await get<Dataset>(workspace, "dataset", id);
      if (!d) throw Error("Base não encontrada.");
      const q = (req.nextUrl.searchParams.get("q") ?? "").toLowerCase(),
        segment = req.nextUrl.searchParams.get("segment");
      const profiles = d.profiles.filter(
        (p) =>
          (!segment || p.segmentId === segment) &&
          p.id.toLowerCase().includes(q),
      );
      const offset = Math.max(
        0,
        Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0,
      );
      return json({
        profiles: profiles.slice(offset, offset + 50),
        total: profiles.length,
      });
    }
    if (action === "customer") {
      const d = await get<Dataset>(
        workspace,
        "dataset",
        req.nextUrl.searchParams.get("dataset") ?? "",
      );
      const p = d?.profiles.find(
        (p) => p.id === req.nextUrl.searchParams.get("id"),
      );
      if (!d || !p) throw Error("Perfil não encontrado.");
      return json({
        profile: p,
        history: d.purchases.filter((h) => h.customerId === p.id),
      });
    }
    if (action === "offer/interpret" && req.method === "POST") {
      return json(await understandOffer(await req.json()));
    }
    if (action === "offer/review" && req.method === "POST") {
      const body = await req.json();
      if (body.humanReviewed !== true)
        throw Error("Revise e confirme a interpretação.");
      const parsed = offerSchema.parse(body);
      const offer: OfferSpec = {
        ...parsed,
        id: randomUUID(),
        humanReviewed: true,
        inferredHypotheses: z
          .array(z.string().max(500))
          .max(10)
          .parse(body.inferredHypotheses ?? []),
        provider: String(body.provider ?? "Revisão humana").slice(0, 150),
        unknowns: z
          .array(z.string().max(500))
          .max(10)
          .parse(body.unknowns ?? []),
      };
      await put(workspace, "offer", offer.id, offer);
      return json(offer);
    }
    if (action === "simulation" && req.method === "POST") {
      if (workspaceBusy(workspace) || await queueBusy(workspace))
        throw Error("Aguarde a simulação atual terminar.");
      const body = z
        .object({
          datasetId: z.union([z.string().uuid(), z.literal("preset-demo-v1")]),
          offerId: z.string().uuid(),
          segments: z.array(z.string()),
          seed: z.number().int().min(0).max(2147483647),
          discount: z.number().min(0).max(100),
          costIncrease: z.number().min(0).max(1000),
        })
        .parse(await req.json());
      const d = await get<Dataset>(workspace, "dataset", body.datasetId),
        offer = await get<OfferSpec>(workspace, "offer", body.offerId);
      if (!d || !offer?.humanReviewed)
        throw Error("Selecione uma base e uma oferta revisada.");
      const total = d.profiles.filter(
        (p) =>
          !body.segments.length || body.segments.includes(p.segmentId ?? ""),
      ).length;
      if (!total)
        throw Error(
          "Não há clientes identificáveis nesta seleção. Analise as transações agregadas na população.",
        );
      const id = randomUUID();
      const sim: Simulation = {
        id,
        offer,
        datasetId: d.id,
        datasetSynthetic: d.synthetic,
        datasetVersion: d.version,
        engineVersion,
        seed: body.seed,
        segments: body.segments,
        status: "ready",
        processed: 0,
        insufficient: {},
        segmentInsufficient: {},
        total,
        createdAt: new Date().toISOString(),
        financialParameters: { discount: body.discount, costIncrease: body.costIncrease },
        scenarios: [
          {
            id: "current",
            name: "Atual",
            price: moneyAmount(offer.price),
            unitCost: offer.unitCost === undefined ? undefined : moneyAmount(offer.unitCost),
          },
          {
            id: "discount",
            name: "Desconto comercial",
            price: discountedPrice(offer.price, body.discount),
            unitCost: offer.unitCost === undefined ? undefined : moneyAmount(offer.unitCost),
          },
          {
            id: "cost_increase",
            name: "Aumento de custos",
            price: moneyAmount(offer.price),
            unitCost:
              offer.unitCost === undefined
                ? undefined
                : increasedCost(offer.unitCost, body.costIncrease),
          },
        ],
        aggregates: Object.fromEntries(
          ["current", "discount", "cost_increase"].map((s) => [
            s,
            { buy: 0, reject: 0, undecided: 0 },
          ]),
        ),
      };
      if (isQueueEnabled()) await enqueueSimulation(workspace, id, sim);
      else {
        await put(workspace, "simulation", id, sim);
        after(() => runSimulation(workspace, id));
      }
      return json(sim);
    }
    if (path[0] === "simulation" && path[1]) {
      const id = path[1];
      const sim = await get<Simulation>(workspace, "simulation", id);
      if (!sim)
        return NextResponse.json(
          { error: "Simulação não encontrada." },
          { status: 404 },
        );
      if (req.method === "POST" && path[2] === "cancel") {
        if (!await cancelSimulation(workspace, id)) throw Error("Esta execução não está ativa.");
        return json({ok:true});
      }
      if (req.method === "POST" && path[2] === "resume") {
        if (sim.status !== "completed") assertEngineVersion(sim.engineVersion);
        if (isQueueEnabled()) await enqueueSimulation(workspace, id);
        else after(() => runSimulation(workspace, id));
        return json({ ok: true });
      }
      if (path[2] === "replay") {
        const scenario = req.nextUrl.searchParams.get("scenario") ?? "current";
        if (!sim.scenarios.some((s) => s.id === scenario))
          throw Error("Cenário inválido.");
        const start =
          Math.floor(
            Math.max(
              0,
              Number(req.nextUrl.searchParams.get("start") ?? 0) || 0,
            ) / 250,
          ) * 250;
        const batch = await readBatch(workspace, id, scenario, start);
        const dataset = await get<Dataset>(workspace, "dataset", sim.datasetId);
        return json({
          ...batch,
          profiles:
            dataset?.profiles.filter((p) =>
              batch.decisions.some((d) => d.customerId === p.id),
            ) ?? [],
        });
      }
      if (path[2] === "export") {
        return new NextResponse(exportSimulation(sim, key => get<CustomerDecision[]>(workspace,"decisions",key)), {
            headers: {
              "Content-Type": "application/json",
              "Content-Disposition": `attachment; filename="simula-${id}.json"`,
              "Cache-Control": "no-store",
            },
          },
        );
      }
      if (role !== "viewer" && !isQueueEnabled() && (sim.status === "ready" || sim.status === "executing")) {
        assertEngineVersion(sim.engineVersion);
        after(() => runSimulation(workspace, id));
      }
      return json(sim);
    }
    if (action === "privacy/delete" && req.method === "POST") {
      if (workspaceBusy(workspace) || uploadBusy(workspace) || agentsBusy(workspace) || offerChatBusy(workspace) || await queueBusy(workspace))
        throw Error(
          "Aguarde o processamento terminar antes de excluir o workspace.",
        );
      const trials=await list<TrialRun>(workspace, "agent_trial");
      if (trials.some(trialActive)) throw Error("Finalize ou cancele as jornadas em Agentes piloto e aguarde o encerramento das tentativas.");
      await removeTrialArtifacts(trials);
      await remove(workspace);
      const res = json({ ok: true });
      res.cookies.delete("simula_session");
      return res;
    }
    return NextResponse.json(
      { error: "Rota não encontrada." },
      { status: 404 },
    );
  } catch (error) {
    const message =
      error instanceof z.ZodError
        ? error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(";")
        : (error as Error).message;
    return NextResponse.json(
      { error: message },
      { status: error instanceof StorageError ? 503 : 400 },
    );
  }
}
export const GET = handle;
export const POST = handle;
