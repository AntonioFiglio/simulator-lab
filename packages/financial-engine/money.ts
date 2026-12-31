// The public contracts use JSON numbers. Convert their decimal representation,
// including scientific notation, to integers before doing any arithmetic.
function decimal(value: number) {
  if (!Number.isFinite(value)) throw RangeError("Informe um número finito.");
  const [coefficient, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = coefficient.split(".");
  const places = fraction.length - Number(exponent);
  return {
    units: BigInt(integer + fraction) * 10n ** BigInt(Math.max(0, -places)),
    scale: 10n ** BigInt(Math.max(0, places)),
  };
}

// Provisional policy: nearest cent, with ties away from zero.
function divideRounded(numerator: bigint, denominator: bigint) {
  if (numerator < 0n) return -((-numerator + denominator / 2n) / denominator);
  return (numerator + denominator / 2n) / denominator;
}

export function cents(value: number) {
  const { units, scale } = decimal(value);
  return divideRounded(units * 100n, scale);
}

export function fromCents(value: bigint) {
  const amount = Number(value) / 100;
  if (!Number.isSafeInteger(Number(value)) || cents(amount) !== value) {
    throw RangeError("Valor fora do limite de precisão de duas casas decimais.");
  }
  return amount;
}

export function moneyAmount(value: number) {
  if (value < 0) throw RangeError("Informe um valor monetário não negativo.");
  return fromCents(cents(value));
}

function adjustedAmount(value: number, percent: number, discount: boolean) {
  if (percent < 0 || percent > (discount ? 100 : 1000))
    throw RangeError("Percentual fora do intervalo permitido.");
  if (value < 0) throw RangeError("Informe um valor monetário não negativo.");
  const { units, scale } = decimal(percent);
  const base = 100n * scale;
  const factor = discount ? base - units : base + units;
  return fromCents(divideRounded(cents(value) * factor, base));
}

export function discountedPrice(price: number, percent: number) {
  return adjustedAmount(price, percent, true);
}

export function increasedCost(cost: number, percent: number) {
  return adjustedAmount(cost, percent, false);
}

export function difference(value: number, reference: number) {
  const base = cents(reference);
  const absolute = cents(value) - base;
  return {
    absolute: fromCents(absolute),
    relative: base === 0n
      ? null
      : fromCents(divideRounded(absolute * 10000n, base < 0n ? -base : base)),
  };
}
