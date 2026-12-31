import assert from "node:assert/strict";
import { test } from "node:test";
import * as engine from "../packages/financial-engine";

const input = {
  product: "Teste",
  month: "2026-10",
  price: 4.35,
  quantity: 1000,
  cost: 1.05,
  discount: 10,
  costIncrease: 10,
};

test("shared commercial operations and financial scenarios agree at half cents", () => {
  const scenarios = engine.calculateFinancial(input);
  assert.equal(scenarios[1].price, 3.92);
  assert.equal(scenarios[1].outputs.revenue, 3920);
  assert.equal(scenarios[1].price, engine.discountedPrice(4.35, 10));
  assert.equal(scenarios[2].cost, 1.16);
  assert.equal(scenarios[2].cost, engine.increasedCost(1.05, 10));
  assert.equal(engine.provisionalRule.version, "provisional-monthly-total-v2");
  assert.equal(engine.provisionalRule.official, false);
});

test("round decimal money and fractional percentages before multiplying by quantity", () => {
  const scenarios = engine.calculateFinancial({ ...input, price: 10.45 });
  assert.equal(scenarios[1].price, 9.41);
  assert.equal(scenarios[1].outputs.revenue, 9410);
  assert.equal(engine.discountedPrice(0.12, 12.5), 0.11);
  assert.equal(engine.increasedCost(0.12, 12.5), 0.14);
  assert.equal(engine.moneyAmount(1.005), 1.01);
  assert.equal(engine.moneyAmount(1e-8), 0);
  assert.equal(engine.discountedPrice(1.005, 1e-7), 1.01);
  const [current] = engine.calculateFinancial({ ...input, price: 1.005, cost: 0.005 });
  assert.deepEqual(current.outputs, { revenue: 1010, cost: 0.01, result: 1009.99 });
  assert.equal(current.calculations[2].result, current.outputs.result);
});

test("signed deltas round half away from zero and zero bases remain undefined", () => {
  const [, discount, increase] = engine.calculateFinancial({
    ...input, price: 0.01, quantity: 1, cost: 0.33, discount: 100, costIncrease: 0,
  });
  assert.deepEqual(discount.deltas.result, { absolute: -0.01, relative: -3.13 });
  assert.deepEqual(increase.deltas.result, { absolute: 0, relative: 0 });
  const [base, loss] = engine.calculateFinancial({
    ...input, price: 0.2, quantity: 3, cost: 0.6, discount: 100,
  });
  assert.equal(base.outputs.result, 0);
  assert.deepEqual(loss.deltas.result, { absolute: -0.6, relative: null });
  const [empty] = engine.calculateFinancial({ ...input, quantity: 0, cost: 0 });
  assert.deepEqual(empty.deltas.revenue, { absolute: 0, relative: null });
});

test("reject invalid inputs and totals that cannot preserve cent precision", () => {
  for (const patch of [
    { price: -0.01 }, { price: Infinity }, { cost: -1 }, { cost: NaN },
    { quantity: 0.5 }, { quantity: -1 }, { discount: 101 }, { costIncrease: 1001 },
  ]) assert.throws(() => engine.calculateFinancial({ ...input, ...patch }));
  assert.throws(() => engine.calculateFinancial({ ...input, price: 1e9, quantity: 1e9 }), /precisão/);
  assert.throws(() => engine.discountedPrice(5, -1));
  assert.throws(() => engine.discountedPrice(5, 100.01));
  assert.throws(() => engine.increasedCost(5, 1001));
  assert.throws(() => engine.increasedCost(-1, 10));
  assert.equal(engine.discountedPrice(1e9, 100), 0);
  assert.equal(engine.increasedCost(1e12, 1000), 11e12);
});
