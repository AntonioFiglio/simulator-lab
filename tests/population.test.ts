import { test } from "node:test";
import assert from "node:assert/strict";
import { demoDataset } from "../apps/web/lib/demo";
import { decide } from "../packages/simulation-core";
import type { Simulation } from "../packages/contracts";

test("demonstration has diverse repeatable attributes without a cliff at 90 reais", () => {
  const dataset = demoDataset("isolated-test");
  assert.equal(dataset.profiles.length, 5000);
  assert.equal(dataset.synthetic, true);
  const attributes = dataset.profiles.map(p => JSON.stringify(p.features));
  assert.ok(new Set(attributes).size > 4500);
  assert.deepEqual(demoDataset("isolated-test").profiles.map(p => JSON.stringify(p.features)), attributes);
  const sim = { offer: { category:"Bem-estar" } } as Simulation;
  const purchases = (price: number) => dataset.profiles.filter(p =>
    decide(p, sim, { id:"current", price, name:"Atual" }).decision === "buy").length;
  assert.ok(Math.abs(purchases(90) - purchases(90.01)) < 15);
});
