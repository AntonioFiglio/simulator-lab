import { normalize } from "../../../packages/ingestion";
import { profileDataset } from "../../../packages/profiling";

// Repeatable fictional examples. Distinct attributes do not imply independent people.
export function demoDataset(salt: string) {
  let state = 20261023;
  const pick = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  };
  const categories = ["Bem-estar", "Educação", "Tecnologia", "Casa", "Esporte"];
  const rows: Record<string, string>[] = [];
  for (let i = 0; i < 5000; i++) {
    const group = i % 5;
    const count = group === 0 ? 3 + pick(3) : group === 3 ? 3 : 1 + pick(2);
    const price = [3600, 1200, 16000, 4200, 2200][group] + pick(group === 2 ? 24000 : 6700);
    const category = pick(3) === 0 ? 1 + pick(4) : 0;
    const last = group === 4 ? 96 + pick(185) : pick(84);
    for (let j = 0; j < count; j++) {
      rows.push({
        customer_id: `ficticio-${i}`, order_id: `pedido-${i}-${j}`,
        purchased_at: new Date(Date.UTC(2026, 9, 23 - last - j * 12)).toISOString().slice(0, 10),
        product: `Item fictício ${j}`,
        category: categories[(category + (group === 3 ? j : 0)) % categories.length],
        quantity: String(1 + pick(2)), unit_price: ((price + pick(850)) / 100).toFixed(2),
      });
    }
  }
  const mapping = Object.fromEntries(Object.keys(rows[0]).map(k => [k, k]));
  const dataset = profileDataset(normalize(rows, mapping, "en-US", salt, "Empresa fictícia · 5.000 perfis"));
  dataset.synthetic = true;
  return dataset;
}
