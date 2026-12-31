// Shared by the browser preview and server-side normalization. No file parsers here.
export type RawRow = Record<string, string | number>;
export const ambiguityMessage = "Números ambíguos";

type ParsedNumber = { value: number; alternative?: number };

// Require complete groups of three. A decimal point in 49.90 cannot be a thousands separator.
const brazilian = /^-?(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d+)?$/;
const international = /^-?(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/;

export function parseNumber(raw: string | number, locale: string): ParsedNumber {
  if (typeof raw === "number") return { value: raw };
  let text = raw.trim().replace(/^(?:R\$|\$)\s*/, "");
  if (/^-?[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(text))
    text = text.replace(/\s/g, "");
  const br = brazilian.test(text)
    ? Number(text.replace(/\./g, "").replace(",", "."))
    : NaN;
  const us = international.test(text) ? Number(text.replace(/,/g, "")) : NaN;
  const [preferred, other] = locale === "pt-BR" ? [br, us] : [us, br];
  if (Number.isNaN(preferred)) return { value: other };
  if (!Number.isNaN(other) && preferred !== other)
    return { value: preferred, alternative: other };
  return { value: preferred };
}

export function numberValue(raw: string | number, locale: string) {
  return parseNumber(raw, locale).value;
}

function dateValue(raw: string, locale: string) {
  let s = raw.trim();
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m)
    s =
      locale === "pt-BR"
        ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
        : `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  s = s.slice(0, 10);
  const d = new Date(s + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(+d) ||
    d.toISOString().slice(0, 10) !== s
  )
    return undefined;
  return s;
}

const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 20 });
const price = new Intl.NumberFormat("pt-BR", {
  style: "currency", currency: "BRL", maximumFractionDigits: 20,
});
export function displayValue(value: number, monetary = false) {
  return (monetary ? price : decimal).format(value);
}

export function interpretRow(
  row: RawRow,
  mapping: Record<string, string>,
  locale: string,
) {
  const cell = (key: string) => {
    const column = mapping[key];
    return column && Object.hasOwn(row, column) ? (row[column] ?? "") : "";
  };
  const text = (key: string) => String(cell(key)).trim();
  const quantity = parseNumber(cell("quantity"), locale);
  const unitPrice = parseNumber(cell("unit_price"), locale);
  const purchasedAt = dateValue(text("purchased_at"), locale);
  const product = text("product");
  const orderId = text("order_id");
  const issues = [];
  if (!orderId) issues.push("pedido ausente");
  if (!product) issues.push("produto ausente");
  if (!purchasedAt) issues.push("data inválida");
  if (!Number.isFinite(quantity.value) || quantity.value <= 0)
    issues.push("quantidade inválida");
  if (!Number.isFinite(unitPrice.value) || unitPrice.value < 0)
    issues.push("preço inválido");
  const ambiguous = [];
  if (quantity.alternative !== undefined)
    ambiguous.push(`quantidade de ${displayValue(quantity.value)} ou ${displayValue(quantity.alternative)}`);
  if (unitPrice.alternative !== undefined)
    ambiguous.push(`preço de ${displayValue(unitPrice.value, true)} ou ${displayValue(unitPrice.alternative, true)}`);
  return {
    orderId, product, purchasedAt, quantity: quantity.value, unitPrice: unitPrice.value,
    customerId: text("customer_id"), category: text("category"),
    issue: issues.join(", "), ambiguity: ambiguous.join(" e "),
  };
}
