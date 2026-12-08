const compactAmountFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});

export function formatCompactBasketAmount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) >= 10_000) {
    return compactAmountFormatter.format(value);
  }
  return value.toLocaleString("en-US");
}

export function formatBasketUsd(rawUsd: string | number): {
  compact: string;
  exact: string;
} {
  const numeric =
    typeof rawUsd === "number"
      ? rawUsd
      : Number(String(rawUsd).replace(/,/g, ""));

  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { compact: "$0.00", exact: "$0.0000" };
  }

  const exact = `$${numeric.toLocaleString("en-US", {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  })}`;

  if (numeric < 0.01) {
    return { compact: "<$0.01", exact };
  }

  const rounded2 = numeric.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return {
    compact: `${numeric < 1 ? "~$" : "$"}${rounded2}`,
    exact,
  };
}
