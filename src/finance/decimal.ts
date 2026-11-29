const unitScale = { 元: 0, 万元: 4, 亿元: 8 } as const;

type Decimal = { coefficient: bigint; scale: number };

export function parseMoney(value: string, unit: keyof typeof unitScale = "元"): Decimal {
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value)) throw new Error(`Invalid decimal: ${value}`);
  const [, fraction = ""] = value.split(".");
  const coefficient = BigInt(value.replace(".", ""));
  const scale = fraction.length - unitScale[unit];
  return scale >= 0 ? { coefficient, scale } : { coefficient: coefficient * 10n ** BigInt(-scale), scale: 0 };
}

function atScale(value: Decimal, scale: number): bigint {
  return value.coefficient * 10n ** BigInt(scale - value.scale);
}

export function decimalText({ coefficient, scale }: Decimal): string {
  if (coefficient === 0n) return "0";
  const negative = coefficient < 0n;
  const digits = (negative ? -coefficient : coefficient).toString().padStart(scale + 1, "0");
  if (scale === 0) return (negative ? "-" : "") + digits;
  const fraction = digits.slice(-scale).replace(/0+$/, "");
  return (negative ? "-" : "") + digits.slice(0, -scale) + (fraction ? "." + fraction : "");
}

export function addMoney(values: string[]): string {
  const parsed = values.map((value) => parseMoney(value));
  const scale = Math.max(0, ...parsed.map((value) => value.scale));
  const coefficient = parsed.reduce((sum, value) => sum + atScale(value, scale), 0n);
  return decimalText({ coefficient, scale });
}

export function negateMoney(value: string): string {
  const amount = parseMoney(value);
  return decimalText({ ...amount, coefficient: -amount.coefficient });
}

export function compareMoney(left: string, right: string): number {
  const delta = addMoney([left, negateMoney(right)]);
  return delta === "0" ? 0 : delta.startsWith("-") ? -1 : 1;
}

export function reportingScale(value: string, unit: keyof typeof unitScale): number {
  return (value.split(".")[1]?.length ?? 0) - unitScale[unit];
}

export function reportedInterval(
  yuan: string, scale: number, rounding: "nearest" | "truncate" | "unspecified" = "unspecified",
): [string, string] {
  function step(multiplier: bigint): string {
    const digits = scale + 1;
    if (digits >= 0) return decimalText({ coefficient: multiplier, scale: digits });
    return decimalText({ coefficient: multiplier * 10n ** BigInt(-digits), scale: 0 });
  }

  // A bare integer or decimal is taken as printed unless rounding was identified.
  if (rounding === "unspecified") return [yuan, yuan];
  if (rounding === "nearest") return [addMoney([yuan, step(-5n)]), addMoney([yuan, step(5n)])];
  return yuan.startsWith("-") ? [addMoney([yuan, step(-10n)]), yuan] : [yuan, addMoney([yuan, step(10n)])];
}

export function intersectReported(intervals: [string, string][]): [string, string] | undefined {
  const [initial, ...remainder] = intervals;
  if (!initial) return undefined;
  const [lower, upper] = remainder.reduce(([left, right], [low, high]) => [
    compareMoney(left, low) >= 0 ? left : low,
    compareMoney(right, high) <= 0 ? right : high,
  ], initial);
  return compareMoney(lower, upper) <= 0 ? [lower, upper] : undefined;
}
