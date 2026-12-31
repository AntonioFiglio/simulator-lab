import type { Dataset } from "../contracts";
import { normalized, type StudyProfile } from "./schema";

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const m = Math.floor(values.length / 2);
  return values.length % 2 ? values[m] : (values[m - 1] + values[m]) / 2;
}

// Price is a unit reference only. First aggregate per buyer so frequent orders
// cannot drown out the other buyers. Never derive willingness to pay from it.
export function profilesFromDataset(
  dataset: Dataset,
  category: string,
  criteria: string[],
): StudyProfile[] {
  const match = normalized(category);
  if (!match) return [];
  const observations = new Map<string, number[]>();
  for (const row of dataset.purchases) {
    if (!row.customerId || normalized(row.category ?? "") !== match) continue;
    const amounts = observations.get(row.customerId) ?? [];
    amounts.push(row.unitPrice);
    observations.set(row.customerId, amounts);
  }
  const segments = new Map<string, { prices: number[]; rows: number }>();
  for (const profile of dataset.profiles) {
    const amounts = observations.get(profile.id);
    if (!amounts?.length) continue;
    const name = profile.segmentId ?? "Sem segmento";
    const group = segments.get(name) ?? { prices: [], rows: 0 };
    group.prices.push(median(amounts));
    group.rows += amounts.length;
    segments.set(name, group);
  }
  return [...segments].map(([name, group]) => {
    const reference = Math.round(median(group.prices) * 100) / 100;
    return {
      name,
      context:
        "Preço unitário de referência calculado pela mediana das medianas por cliente. Necessidades e orçamento ainda desconhecidos.",
      basis: dataset.synthetic ? "assumption" : "observed",
      source: [
        dataset.synthetic ? "Base fictícia" : "Compras",
        dataset.version,
        category.trim(),
        group.rows + " linhas",
        group.prices.length + " clientes",
        "até " + dataset.referenceDate,
      ].join(" · "),
      weight: group.prices.length,
      period: "unit",
      referencePrice: reference > 0 && reference <= 1e9 ? reference : null,
      referenceCategory: category.trim(),
      budget: null,
      needs: criteria.map(() => "ignore"),
    };
  });
}
