/// <reference types="vite/client" />

export type CouponResult =
  | { discount: { discountCents: number } }
  | { error: string };
export type Order = { id: number; placed: string; name: string; cents: number };
export function money(cents: number) {
  return "$" + (cents / 100).toFixed(2);
}
export function displayDate(iso: string) {
  const [year, month, day] = iso.split("-");
  return [month, day, year].join("/");
}

type ShopRules = {
  coupon(result: CouponResult): { discount: number; message: string };
  lineTotal(unitCents: number, quantity: number): number;
  searchKey(text: string): string;
  postalKey(zip: string): string;
  newest(a: Order, b: Order): number;
};

function applied(discount: number) {
  return { discount, message: "Discount applied: " + money(discount) };
}

const original: ShopRules = {
  coupon(result) {
    // The client assumes every JSON response is a successful redemption.
    const receipt = result as { discount: { discountCents: number } };
    return applied(receipt.discount.discountCents);
  },
  lineTotal(unitCents, quantity) {
    const displayPrice = money(unitCents);
    return Math.round(Number(displayPrice) * quantity * 100);
  },
  searchKey(text) {
    return text.toLowerCase();
  },
  postalKey(zip) {
    return String(Number(zip));
  },
  newest(a, b) {
    return displayDate(b.placed).localeCompare(displayDate(a.placed));
  },
};

const patched: ShopRules = {
  coupon(result) {
    if ("error" in result)
      return {
        discount: 0,
        message:
          result.error === "NullDiscountCalculation"
            ? "Coupon expired"
            : "Coupon unavailable",
      };
    return applied(result.discount.discountCents);
  },
  lineTotal(unitCents, quantity) {
    return unitCents * quantity;
  },
  searchKey(text) {
    return text.trim().replace(/\s+/g, " ").toLowerCase();
  },
  postalKey(zip) {
    return zip;
  },
  newest(a, b) {
    return Date.parse(b.placed) - Date.parse(a.placed);
  },
};

// Vite replaces MODE at build time and eliminates the unused implementation.
export const rules = import.meta.env.MODE === "buggy" ? original : patched;
