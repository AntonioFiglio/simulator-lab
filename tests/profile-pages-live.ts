import assert from "node:assert/strict";
import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { put, remove } from "../apps/web/lib/db";
import { supabaseAdmin } from "../apps/web/lib/supabase";
import {
  profilePage,
  profileDetail,
  replayProfiles,
} from "../apps/web/lib/profile-pages";

const workspace = randomBytes(32).toString("hex"),
  other = randomBytes(32).toString("hex");
const dataset = randomUUID();
const profiles = Array.from({ length: 271 }, (_, i) => ({
  id: i === 3 ? "A%B_C" : "ID" + i,
  segmentId: i % 2 ? "high" : "low",
  features: {
    ordersCount: 1,
    totalSpent: i,
    averageOrderValue: i,
    favoriteCategories: [],
  },
  purchaseHistoryIds: [String(i)],
  datasetVersion: "one",
}));
const purchases = [3, 4, 3].map((i, n) => ({
  id: String(n),
  customerId: profiles[i].id,
  product: "Test",
}));
const input = { profiles, purchases };
async function main() {
  if (
    process.env.SUPABASE_URL !== "http://127.0.0.1:57451" ||
    process.env.SIMULA_LOCAL_SUPABASE !== "true" ||
    !process.env.SUPABASE_ANON_KEY
  )
    throw Error("Execute só no Supabase isolado local.");
  const originalFetch = globalThis.fetch;
  const savedKey = process.env.SIMULA_ENCRYPTION_KEY;
  let legacyReads = 0,
    withoutMigration = false;
  globalThis.fetch = async (url, options) => {
    if (
      withoutMigration &&
      String(url).includes("/rest/v1/rpc/simula_profiles")
    )
      return Response.json(
        { code: "PGRST202", message: "Missing RPC" },
        { status: 404 },
      );
    if (
      String(url).includes("/rest/v1/simula_records?") &&
      options?.method === "GET"
    )
      legacyReads++;
    return originalFetch(url, options);
  };
  try {
    await put(workspace, "workspace", "info", { name: "Perfis" });
    await put(other, "workspace", "info", { name: "Isolado" });
    await put(workspace, "dataset", dataset, input);
    await put(other, "dataset", dataset, {
      profiles: [profiles[5]],
      purchases: [],
    });
    const filtered = profiles.filter((p) => p.segmentId === "high");
    assert.deepEqual(await profilePage(workspace, dataset, "", "high", 50), {
      total: filtered.length,
      profiles: filtered.slice(50, 100),
    });
    assert.deepEqual(await profilePage(workspace, dataset, "a%b_", null, 0), {
      total: 1,
      profiles: [profiles[3]],
    });
    assert.deepEqual(await profilePage(workspace, dataset, "%", null, 0), {
      total: 1,
      profiles: [profiles[3]],
    });
    assert.deepEqual(await profilePage(workspace, dataset, "iD", "low", 500), {
      total: 136,
      profiles: [],
    });
    assert.deepEqual(await profileDetail(workspace, dataset, profiles[3].id), {
      profile: profiles[3],
      history: [purchases[0], purchases[2]],
    });
    assert.deepEqual(
      await replayProfiles(workspace, dataset, [
        "ID270",
        "ID1",
        "ID1",
        "absent",
      ]),
      [profiles[1], profiles[270]],
    );
    assert.deepEqual(
      await replayProfiles(
        workspace,
        dataset,
        profiles.slice(0, 250).map((p) => p.id),
      ),
      profiles.slice(0, 250),
    );
    assert.deepEqual(await replayProfiles(other, dataset, ["ID1"]), []);
    await assert.rejects(
      profileDetail(other, dataset, profiles[3].id),
      /Perfil não encontrado/,
    );
    await assert.rejects(
      profilePage(other, "absent", "", null, 0),
      /Base não encontrada/,
    );
    assert.equal(
      legacyReads,
      0,
      "v2 must not read the whole dataset from PostgREST",
    );
    const anon = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_ANON_KEY,
      { auth: { persistSession: false } },
    );
    assert.ok(
      (
        await anon.rpc("simula_profiles", {
          p_workspace: workspace,
          p_dataset: dataset,
          p_mode: "page",
        })
      ).error,
    );

    const key = randomBytes(32),
      iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = {
      v: 1,
      iv: iv.toString("hex"),
      content: Buffer.concat([
        cipher.update(JSON.stringify(input)),
        cipher.final(),
      ]).toString("base64"),
      tag: cipher.getAuthTag().toString("hex"),
    };
    const { error } = await supabaseAdmin()
      .from("simula_records")
      .insert({ workspace, kind: "dataset", id: "legacy", data });
    assert.ok(!error);
    process.env.SIMULA_ENCRYPTION_KEY = key.toString("hex");
    assert.deepEqual(await profilePage(workspace, "legacy", "a%b_", null, 0), {
      total: 1,
      profiles: [profiles[3]],
    });
    assert.deepEqual(await profileDetail(workspace, "legacy", profiles[3].id), {
      profile: profiles[3],
      history: [purchases[0], purchases[2]],
    });
    assert.deepEqual(
      await replayProfiles(workspace, "legacy", ["ID270", "ID1"]),
      [profiles[1], profiles[270]],
    );
    assert.equal(legacyReads, 3);
    withoutMigration = true;
    assert.deepEqual(await profilePage(workspace, dataset, "a%b_", null, 0), {
      total: 1,
      profiles: [profiles[3]],
    });
    assert.deepEqual(await profileDetail(workspace, dataset, profiles[3].id), {
      profile: profiles[3],
      history: [purchases[0], purchases[2]],
    });
    assert.deepEqual(
      await replayProfiles(workspace, dataset, ["ID270", "ID1"]),
      [profiles[1], profiles[270]],
    );
    assert.equal(legacyReads, 6);
    console.log(
      "PASS v2 page, literal search, detail, replay 250, no full transfer, isolation, v1 and missing migration fallback",
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.SIMULA_ENCRYPTION_KEY;
    else process.env.SIMULA_ENCRYPTION_KEY = savedKey;
    await remove(workspace);
    await remove(other);
  }
}
main().catch((e) => {
  console.error(
    e instanceof Error ? e.message.slice(0, 180) : "Falha no teste local.",
  );
  process.exitCode = 1;
});
