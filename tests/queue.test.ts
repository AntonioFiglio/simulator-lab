import { test } from "node:test";
import assert from "node:assert/strict";
import { runSimulation } from "../services/workers/simulation";
import { engineVersion } from "../packages/simulation-core";
import type { Simulation } from "../packages/contracts";

function db(simulation: Record<string, unknown>) {
  const data = new Map<string, unknown>([
    ["simulation", {
      id: "sim", engineVersion, datasetId: "data", datasetVersion: "v1",
      status: "ready", total: 1, processed: 0, segments: [],
      scenarios: [{ id: "current", name: "Atual", price: 5 }], offer: {},
      aggregates: { current: { buy: 0, undecided: 0, reject: 0 } },
      ...simulation,
    }],
    ["dataset", {
      version: "v1",
      profiles: [{
        id: "p", segmentId: "Grupo", purchaseHistoryIds: [],
        features: { ordersCount: 1, usualPriceRange: [1, 5], favoriteCategories: [] },
      }],
    }],
  ]);
  return {
    async get<T>(_: string, kind: string, _key: string) {
      return structuredClone(data.get(kind)) as T;
    },
    async put(_: string, kind: string, _key: string, value: unknown) {
      data.set(kind, structuredClone(value));
    },
    result() { return data.get("simulation") as Simulation; },
    data,
  };
}

test("worker rejects a dataset changed after enqueue before writing decisions", async () => {
  const storage = db({ datasetVersion: "v0" });
  await runSimulation("scope", "sim", storage);
  assert.equal(storage.result().status, "partial_failure");
  assert.equal(storage.result().processed, 0);
  assert.equal(storage.data.has("decisions"), false);
});

test("insufficient evidence stays a subset of undecided per segment and scenario", async () => {
  const storage = db({ insufficient: {}, segmentInsufficient: {} });
  await runSimulation("scope", "sim", storage);
  const sim = storage.result();
  assert.equal(sim.status, "completed");
  assert.equal(sim.aggregates.current.undecided, 1);
  assert.equal(sim.insufficient?.current, 1);
  assert.equal(sim.segmentInsufficient?.current.Grupo, 1);
});

test("resume preserves legacy aggregates without inventing evidence coverage", async () => {
  const storage = db({});
  await runSimulation("scope", "sim", storage);
  assert.equal(storage.result().status, "completed");
  assert.equal(storage.result().insufficient, undefined);
  assert.equal(storage.result().segmentInsufficient, undefined);
  const [decision] = storage.data.get("decisions") as {affinityScore?: number; insufficientReason?: string}[];
  assert.equal(typeof decision.affinityScore, "number");
  assert.equal(decision.insufficientReason, undefined);
  const previous = structuredClone(storage.data);
  await runSimulation("scope", "sim", storage);
  assert.deepEqual(storage.data, previous);
});
