import type { ComicDramaQuotedMedia } from "@/shared/api/comicDrama";

export const MEDIA_BATCH_LIMIT = 6;

type Details = ComicDramaQuotedMedia["details"];

/** Quotes carry total prices, not unit rates. Keep each currency separate at the ledger's six-decimal scale. */
export function quotedPrice({ priceUnknown, estimatedCost, currency }: Details) {
  const unit = currency?.trim();
  if (priceUnknown || !unit || estimatedCost == null || !/^\d+(\.\d{1,6})?$/u.test(String(estimatedCost))) return;
  const [whole, fraction = ""] = String(estimatedCost).split(".");
  return { unit, amount: estimatedCost, micros: BigInt(`${whole}${fraction.padEnd(6, "0")}`) };
}

export function batchCost(details: Details[]) {
  const known = new Map<string, bigint>();
  let unknown = 0;
  for (const detail of details) {
    const price = quotedPrice(detail);
    if (!price) unknown++;
    else known.set(price.unit, (known.get(price.unit) ?? 0n) + price.micros);
  }
  const totals = Array.from(known, ([unit, micros]) => {
    const digits = String(micros).padStart(7, "0");
    const fraction = digits.slice(-6).replace(/0+$/u, "");
    return `${digits.slice(0, -6)}${fraction ? `.${fraction}` : ""} ${unit}`;
  });
  return { totals, unknown };
}
