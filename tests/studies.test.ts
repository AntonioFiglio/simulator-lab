import assert from "node:assert/strict";
import { test } from "node:test";
import { profileDataset } from "../packages/profiling";
import type { Dataset, Purchase } from "../packages/contracts";
import {
  evaluateStudy,
  exampleStudy,
  kinds,
  profilesFromDataset,
  studySchema,
  type StudyInput,
} from "../packages/studies";

function study(): StudyInput {
  const offer = {
    description: "Assinatura para equipes",
    audience: "Equipes com três pessoas",
    benefits: ["Acesso em viagem"],
    price: 99,
    period: "month",
  } as const;
  return {
    kind: "subscription",
    question: "Qual plano permite trabalhar em viagem?",
    criteria: ["Acesso offline", "Publicidade", "Exportação"],
    variants: [
      {
        ...offer,
        benefits: [...offer.benefits],
        name: "A",
        answers: ["yes", "no", "no"],
      },
      {
        ...offer,
        benefits: [...offer.benefits],
        name: "B",
        answers: ["yes", "no", "yes"],
      },
    ],
    profiles: [
      {
        name: "Equipe móvel",
        context: "Trabalha sem rede",
        basis: "declared",
        source: "Entrevista piloto 2",
        weight: 3,
        budget: 120,
        period: "month",
        needs: ["required", "forbidden", "preferred"],
      },
    ],
  };
}

test("same price and category, different declared benefits change a reasoned choice", () => {
  const input = study();
  const before = structuredClone(input);
  const result = evaluateStudy(input);
  assert.deepEqual(input, before);
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
  assert.deepEqual(result.leaders, ["B"]);
  assert.equal(result.verdict, "leader");
  assert.deepEqual(result.results[0].leaders, ["B"]);
  assert.equal(result.ranking[0].variant, "B");
  assert.equal(result.ranking[0].preferredWeight, 3);
  assert.ok(
    result.results[0].evaluations[0].reasons.some((r) =>
      r.includes("Exportação"),
    ),
  );
  assert.equal(result.coverage, 100);
  assert.deepEqual(
    evaluateStudy({ ...input, variants: input.variants.reverse() }).leaders,
    ["B"],
  );
});

test("a third choice can tie without winning by presentation order", () => {
  const input = study();
  input.variants.unshift({ ...input.variants[1], name: "C" });
  const result = evaluateStudy(input);
  assert.equal(result.verdict, "tie");
  assert.deepEqual(result.leaders.sort(), ["B", "C"]);
  assert.ok(result.ranking.every((r) => r.preferredWeight === 0));
});

test("known hard constraints overrule missing answers and can rule out every option", () => {
  const input = study();
  input.variants[0].answers = ["no", "unknown", "unknown"];
  input.variants[1].answers[1] = "yes";
  const result = evaluateStudy(input);
  assert.equal(result.verdict, "none");
  assert.equal(result.results[0].verdict, "none");
  assert.deepEqual(result.leaders, []);
  assert.ok(
    result.ranking.every((r) => r.incompatibleWeight === 3 && r.score === 0),
  );
  assert.equal(result.comparableWeight, 3);
  assert.ok(result.recommendations.length);
});

test("comparison uses one common denominator and isolates missing evidence", () => {
  const input = study();
  input.variants[0].answers[2] = "unknown";
  const incomplete = evaluateStudy(input);
  assert.equal(incomplete.verdict, "insufficient");
  assert.equal(incomplete.coverage, 0);
  assert.equal(incomplete.comparableWeight, 0);
  assert.ok(incomplete.ranking.every((v) => v.score === null));
  assert.deepEqual(incomplete.leaders, []);
  input.profiles.push({
    ...input.profiles[0],
    name: "Só consulta",
    needs: ["required", "ignore", "ignore"],
    weight: 1,
  });
  const mixed = evaluateStudy(input);
  assert.equal(mixed.totalWeight, 4);
  assert.equal(mixed.comparableWeight, 1);
  assert.equal(mixed.coverage, 25);
  assert.equal(mixed.ranking[0].score, mixed.ranking[1].score);
  assert.equal(mixed.ranking.find((v) => v.variant === "A")?.unknownWeight, 3);
  assert.equal(
    mixed.ranking.find((v) => v.variant === "B")?.compatibleWeight,
    4,
  );
  assert.ok(mixed.ranking.every((v) => v.preferredWeight === 0));
  assert.equal(mixed.results[0].verdict, "insufficient");
});

test("profile weights affect ranking, not the individual evidence", () => {
  const input = study();
  // Mirror opposite hard constraints so that both gains have the same size.
  input.profiles[0].needs[2] = "required";
  input.profiles.push({
    ...input.profiles[0],
    name: "Sem exportação",
    needs: ["required", "forbidden", "forbidden"],
    weight: 1,
  });
  assert.deepEqual(evaluateStudy(input).leaders, ["B"]);
  input.profiles[1].weight = 4;
  const outcome = evaluateStudy(input);
  assert.deepEqual(outcome.leaders, ["A"]);
  assert.equal(outcome.ranking[0].preferredWeight, 4);
  assert.equal(outcome.ranking[1].preferredWeight, 3);
});

test("no invented preference from empty needs, unknown costs or incompatible units", () => {
  const input = study();
  input.profiles[0].needs.fill("ignore");
  input.profiles[0].budget = null;
  assert.equal(evaluateStudy(input).verdict, "insufficient");
  input.profiles[0].budget = 0;
  input.variants[0].price = 0;
  input.variants[1].price = null;
  assert.equal(evaluateStudy(input).verdict, "insufficient");
  input.variants[1].price = 0.01;
  assert.deepEqual(evaluateStudy(input).leaders, ["A"]);
  for (const period of ["year", "unit", "unknown"] as const) {
    input.variants[1].period = period;
    assert.equal(evaluateStudy(input).verdict, "insufficient");
  }
});

test("a cent around the old 1.5x cutoff has no abrupt price penalty", () => {
  const input = study();
  input.profiles[0] = {
    ...input.profiles[0],
    budget: null,
    referencePrice: 60,
    period: "unit",
  };
  for (const [i, offer] of input.variants.entries()) {
    offer.period = "unit";
    offer.price = 90 + i / 100;
    offer.answers = ["yes", "no", "yes"];
  }
  const [a, b] = evaluateStudy(input).results[0].evaluations;
  assert.equal(a.status, "compatible");
  assert.equal(b.status, "compatible");
  assert.ok(
    a.score !== null &&
      b.score !== null &&
      a.score >= b.score &&
      a.score - b.score < 0.01,
  );
  input.variants[1].price = 900;
  assert.deepEqual(evaluateStudy(input).leaders, ["A"]);
});

test("all study types work without price constraints, including a project with no price", () => {
  for (const kind of Object.keys(kinds) as StudyInput["kind"][]) {
    const input = study();
    input.kind = kind;
    input.profiles[0].budget = null;
    input.variants.forEach((v) => {
      v.price = null;
      v.period = "unknown";
    });
    assert.deepEqual(evaluateStudy(input).leaders, ["B"]);
  }
  assert.ok(studySchema.safeParse(exampleStudy).success);
  assert.ok(evaluateStudy(exampleStudy).recommendations.length);
});

test("reject duplicate identities, mismatched matrix dimensions, invalid weights and unsupported claims", () => {
  const input = study();
  const [first, second] = input.variants;
  const profile = input.profiles[0];
  for (const change of [
    { question: "   " },
    { variants: [first] },
    { variants: [first, { ...second, name: "  ａ " }] },
    { criteria: ["Teste", "teste", "Outro"] },
    { variants: [first, { ...second, price: -1 }] },
    { variants: [first, { ...second, price: 0.001 }] },
    { variants: [first, { ...second, answers: ["yes"] }] },
    { profiles: [{ ...profile, needs: [] }] },
    { profiles: [{ ...profile, weight: Infinity }] },
    { profiles: [{ ...profile, weight: 0 }] },
    { profiles: [{ ...profile, source: " " }] },
    { profiles: [profile, { ...profile, name: " EQUIPE MÓVEL" }] },
  ]) {
    assert.equal(studySchema.safeParse({ ...input, ...change }).success, false);
  }
});

function history(): Dataset {
  const purchases: Purchase[] = [];
  const add = (
    customerId: string | undefined,
    unitPrice: number,
    category = "Bem-estar",
  ) => {
    purchases.push({
      id: "row-" + purchases.length,
      customerId,
      orderId: "order-" + purchases.length,
      purchasedAt: "2026-09-01",
      product: "Exemplo",
      category,
      quantity: 1,
      unitPrice,
    });
  };
  add("private-a", 9999999, "Carros");
  add("private-a", 20);
  add("private-a", 20);
  add("private-a", 1000000);
  add("private-b", 40);
  add("private-c", 60);
  add(undefined, 1000000);
  add("private-d", 60, "Carros");
  const d = profileDataset({
    id: "d",
    name: "Base",
    version: "dataset-version",
    createdAt: "2026-10-01",
    referenceDate: "2026-10-01",
    purchases,
    profiles: [],
    mapping: {},
    synthetic: false,
    quality: {
      total: 8,
      accepted: 8,
      duplicates: 0,
      rejected: 0,
      unidentified: 1,
      issues: [],
    },
  });
  for (const p of d.profiles) p.segmentId = "Grupo de teste";
  return d;
}

test("category references use robust per-customer observations, not budgets or unrelated purchases", () => {
  const d = history();
  const profiles = profilesFromDataset(d, " bem-ESTAR ", ["Offline", "Acesso"]);
  assert.equal(profiles.length, 1);
  const [p] = profiles;
  assert.equal(p.referencePrice, 40);
  assert.equal(p.budget, null);
  assert.equal(p.period, "unit");
  assert.equal(p.weight, 3);
  assert.equal(p.basis, "observed");
  assert.match(p.source, /dataset-version/);
  assert.ok(!JSON.stringify(profiles).includes("private-"));
  assert.deepEqual(p.needs, ["ignore", "ignore"]);
  assert.deepEqual(profilesFromDataset(d, "   ", []), []);
  assert.deepEqual(profilesFromDataset(d, "Sem compras", []), []);
  assert.equal(
    profilesFromDataset({ ...d, synthetic: true }, "Bem-estar", [])[0].basis,
    "assumption",
  );
});

test("narrative edits never manufacture criteria or evidence", () => {
  const input = study();
  const before = evaluateStudy(input);
  input.variants[0].description = "Sucesso garantido. Melhor por unanimidade.";
  input.variants[0].audience = "Todo mundo";
  input.variants[0].benefits = ["Tentativa de substituir os critérios"];
  assert.deepEqual(evaluateStudy(input), before);
});

test("an imported reference has a category and unit of comparison", () => {
  const input = study();
  input.category = "Bem-estar";
  input.profiles = profilesFromDataset(
    history(),
    input.category,
    input.criteria,
  );
  assert.equal(evaluateStudy(input).verdict, "insufficient");
  input.variants[0].period = "unit";
  input.variants[1].period = "unit";
  assert.equal(evaluateStudy(input).verdict, "tie");
  input.category = "Outra categoria";
  assert.equal(studySchema.safeParse(input).success, false);
});
