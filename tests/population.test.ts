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

test("missing evidence is distinct from ambivalence, without a fabricated score", () => {
  const p = demoDataset("test").profiles[0];
  const scenario = { id:"current", name:"Atual", price:2 };
  const run = (category:string) => decide(p, {offer:{category}} as Simulation, scenario);
  Object.assign(p.features, { ordersCount:1, daysSinceLastPurchase:2, usualPriceRange:[1,2], favoriteCategories:["A"] });
  const undecided = run("B");
  assert.equal(undecided.decision, "undecided");
  assert.equal(undecided.insufficientReason, undefined);
  assert.equal(undecided.affinityScore, 0.65);
  for (const modify of [{}, {favoriteCategories:[]}, {favoriteCategories:["A"], usualPriceRange:[0,0]}]) {
    Object.assign(p.features, modify);
    const result = run(Object.keys(modify).length ? "A":" ");
    assert.equal(result.decision, "undecided");
    assert.ok(result.insufficientReason);
    assert.equal(result.affinityScore, undefined);
  }
});
