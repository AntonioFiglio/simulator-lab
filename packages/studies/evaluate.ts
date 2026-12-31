import {
  answers,
  needs,
  periods,
  studySchema,
  type StudyInput,
  type StudyProfile,
  type StudyVariant,
} from "./schema";

export const studyVersion = "compatibility-v2";
export type Verdict = "leader" | "tie" | "none" | "insufficient";
type Evaluation = {
  variant: string;
  status: "compatible" | "incompatible" | "insufficient";
  score: number | null;
  reasons: string[];
};
type Outcome = { verdict: Verdict; leaders: string[] };
type ProfileResult = Outcome & {
  profile: string;
  weight: number;
  evaluations: Evaluation[];
};
type Rank = {
  variant: string;
  score: number | null;
  compatibleWeight: number;
  incompatibleWeight: number;
  unknownWeight: number;
  preferredWeight: number;
};
export type StudyResult = Outcome & {
  version: string;
  totalWeight: number;
  comparableWeight: number;
  coverage: number;
  ranking: Rank[];
  results: ProfileResult[];
  recommendations: string[];
  limitations: string[];
};

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const round = (n: number) => Math.round(n * 10000) / 10000;

function evaluateVariant(
  profile: StudyProfile,
  variant: StudyVariant,
  criteria: string[],
): Evaluation {
  let violation = false;
  let unknown = false;
  let points = 0;
  let count = 0;
  const reasons: string[] = [];
  profile.needs.forEach((need, i) => {
    if (need === "ignore") return;
    const answer = variant.answers[i];
    count++;
    const label = criteria[i] + " (" + needs[need] + ") · " + answers[answer];
    if (answer === "unknown") {
      unknown = true;
      reasons.push(label + ". Falta confirmar.");
    } else if (answer === (need === "forbidden" ? "no" : "yes")) {
      points++;
      reasons.push(label + ". Critério atendido.");
    } else if (need === "preferred") {
      reasons.push(label + ". Preferência não atendida.");
    } else {
      violation = true;
      reasons.push(label + ". Conflito com uma restrição.");
    }
  });

  // A declared ceiling supersedes a historical reference. Never convert annual
  // subscriptions or unit purchases into a monthly price implicitly.
  const ceiling = profile.budget;
  const reference = profile.referencePrice;
  if (ceiling !== null || (reference != null && reference > 0)) {
    count++;
    const unit = ceiling === null ? "unit" : profile.period;
    const price = variant.price;
    if (price === null) {
      unknown = true;
      reasons.push("Falta informar o preço para comparar com o perfil.");
    } else if (unit === "unknown" || unit !== variant.period) {
      unknown = true;
      reasons.push(
        "Períodos sem comparação direta. Perfil " +
          periods[unit] +
          ", alternativa " +
          periods[variant.period] +
          ".",
      );
    } else if (ceiling !== null) {
      if (price > ceiling) {
        violation = true;
        reasons.push(
          "O preço de " +
            money.format(price) +
            " excede o teto de " +
            money.format(ceiling) +
            ".",
        );
      } else {
        points += ceiling === 0 ? 1 : ceiling / (ceiling + price);
        reasons.push(
          "O preço de " +
            money.format(price) +
            " cabe no teto de " +
            money.format(ceiling) +
            ".",
        );
      }
    } else if (reference != null && reference > 0) {
      points += price <= reference ? 1 : reference / price;
      reasons.push(
        "Preço unitário de " +
          money.format(price) +
          " comparado à referência de " +
          money.format(reference) +
          ". O histórico não estabelece um teto.",
      );
    }
  }
  if (!count) {
    unknown = true;
    reasons.push(
      "Defina uma necessidade, um orçamento ou uma referência unitária para este perfil.",
    );
  }
  // One known veto suffices, even if some other facts remain unknown.
  if (violation)
    return { variant: variant.name, status: "incompatible", score: 0, reasons };
  if (unknown)
    return {
      variant: variant.name,
      status: "insufficient",
      score: null,
      reasons,
    };
  return {
    variant: variant.name,
    status: "compatible",
    score: round((points * 100) / count),
    reasons,
  };
}

function outcome(
  candidates: { variant: string; score: number | null }[],
): Outcome {
  if (candidates.some((item) => item.score === null))
    return { verdict: "insufficient", leaders: [] };
  const best = Math.max(...candidates.map((item) => item.score ?? 0));
  if (!best) return { verdict: "none", leaders: [] };
  const leaders = candidates
    .filter((item) => item.score === best)
    .map((item) => item.variant);
  return { verdict: leaders.length === 1 ? "leader" : "tie", leaders };
}

export function evaluateStudy(input: StudyInput): StudyResult {
  const { variants, profiles, criteria } = studySchema.parse(input);
  const results: ProfileResult[] = profiles.map((profile) => {
    const evaluations = variants.map((variant) =>
      evaluateVariant(profile, variant, criteria),
    );
    return {
      profile: profile.name,
      weight: profile.weight,
      evaluations,
      ...outcome(evaluations),
    };
  });
  const totalWeight = results.reduce((total, r) => total + r.weight, 0);
  const comparableWeight = results.reduce(
    (total, r) => (r.verdict === "insufficient" ? total : total + r.weight),
    0,
  );
  const ranking = variants
    .map((v, i): Rank => {
      const rank: Rank = {
        variant: v.name,
        score: null,
        compatibleWeight: 0,
        incompatibleWeight: 0,
        unknownWeight: 0,
        preferredWeight: 0,
      };
      let sum = 0;
      for (const r of results) {
        const evaluation = r.evaluations[i];
        if (evaluation.status === "compatible")
          rank.compatibleWeight += r.weight;
        else if (evaluation.status === "incompatible")
          rank.incompatibleWeight += r.weight;
        else rank.unknownWeight += r.weight;
        // Use the same subset of profiles for *every* variant's score and choice.
        if (r.verdict === "insufficient") continue;
        sum += (evaluation.score ?? 0) * r.weight;
        if (r.verdict === "leader" && r.leaders[0] === v.name)
          rank.preferredWeight += r.weight;
      }
      if (comparableWeight) rank.score = round(sum / comparableWeight);
      return rank;
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const decision = outcome(ranking);
  const recommendations: string[] = [];
  if (decision.verdict === "leader")
    recommendations.push(
      "Priorize " +
        decision.leaders[0] +
        " para validar com participantes dos perfis comparáveis.",
    );
  else if (decision.verdict === "tie")
    recommendations.push(
      "Empate entre " +
        decision.leaders.join(" e ") +
        ". Teste com pessoas quais critérios faltam para decidir.",
    );
  else if (decision.verdict === "none")
    recommendations.push(
      "Nenhuma alternativa obteve pontos nos perfis comparáveis. Revise as restrições e considere outra proposta.",
    );
  else
    recommendations.push(
      "Comparação inconclusiva. Complete as informações antes de escolher uma alternativa.",
    );

  for (const r of results) {
    const missing = r.evaluations
      .filter((e) => e.status === "insufficient")
      .map((e) => e.variant);
    if (missing.length)
      recommendations.push(
        "Confira os dados de " +
          r.profile +
          " para " +
          missing.join(", ") +
          ".",
      );
    if (
      r.verdict === "none" &&
      r.evaluations.every((e) => e.status === "incompatible")
    )
      recommendations.push(
        "Nenhuma opção atende às restrições de " +
          r.profile +
          ". Revise os conflitos antes de testar.",
      );
  }
  const limitations = [
    "O índice de 0 a 100 é uma hipótese de compatibilidade, sem estimativa de conversão, uso ou preferência humana.",
    "Cada critério ativo vale uma parte igual. Atendido vale 1, preferência não atendida vale 0. Uma restrição violada zera a alternativa.",
    "O preço conta uma vez. Quando cabe no teto, vale teto dividido pela soma de teto e preço. Gratuidade com teto zero vale 1. Sem teto, preços até a referência unitária valem 1 e, acima dela, referência dividida pelo preço.",
    "O ranking pondera os perfis com dados para todas as alternativas. Preferência exclusiva conta apenas líderes individuais sem empate.",
    "Descrição, benefícios, público e contexto orientam a revisão. Só a matriz de critérios e os parâmetros de preço entram no índice.",
  ];
  if (comparableWeight < totalWeight)
    limitations.unshift(
      "Perfis com informação insuficiente foram excluídos do ranking de todas as alternativas. Confira a cobertura.",
    );
  if (profiles.some((p) => p.basis === "assumption"))
    limitations.unshift(
      "Há perfis hipotéticos. Os pesos não demonstram representatividade de mercado.",
    );

  return {
    version: studyVersion,
    totalWeight,
    comparableWeight,
    coverage: round((100 * comparableWeight) / totalWeight),
    ranking,
    results,
    ...decision,
    recommendations,
    limitations,
  };
}
