/**
 * Positionsrabatt: wird vom Einzelpreis abgezogen, entweder in Prozent oder als Betrag je Stück.
 * Shared by the offer editor, offer/AB/invoice PDFs and the signed-offer conversion so every
 * document shows the same discounted amounts.
 */
export type LineDiscountMode = 'pct' | 'eur';

export interface LineDiscountInput {
  quantity?: unknown;
  rate?: unknown;
  discount_mode?: unknown;
  discount_value?: unknown;
}

export interface LineDiscountResult {
  quantity: number;
  rate: number;
  mode: LineDiscountMode;
  value: number;
  /** Abzug je Stück in Währung */
  unitDiscount: number;
  /** Einzelpreis nach Rabatt */
  unitPrice: number;
  /** Rabatt der ganzen Position (Menge × Abzug je Stück) */
  discountTotal: number;
  /** Positionssumme nach Rabatt */
  lineTotal: number;
  hasDiscount: boolean;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function lineDiscountMode(v: unknown): LineDiscountMode {
  return v === 'pct' ? 'pct' : 'eur';
}

export function calcLineDiscount(line: LineDiscountInput): LineDiscountResult {
  const quantity = num(line.quantity);
  const rate = num(line.rate);
  const mode = lineDiscountMode(line.discount_mode);
  const value = Math.max(0, num(line.discount_value));
  let unitDiscount = 0;
  if (rate > 0 && value > 0) {
    unitDiscount = mode === 'pct' ? r2((rate * Math.min(value, 100)) / 100) : r2(Math.min(value, rate));
  }
  const unitPrice = r2(rate - unitDiscount);
  const discountTotal = r2(quantity * unitDiscount);
  const lineTotal = r2(quantity * rate - discountTotal);
  return { quantity, rate, mode, value, unitDiscount, unitPrice, discountTotal, lineTotal, hasDiscount: discountTotal > 0 };
}

export function hasAnyLineDiscount(lines: LineDiscountInput[] | null | undefined): boolean {
  return (lines || []).some((l) => calcLineDiscount(l).hasDiscount);
}

const pctText = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`;

/** Text für die Rabattspalte, z. B. „−10 %" oder „−500,00 €"; leer ohne Rabatt. */
export function lineDiscountLabel(line: LineDiscountInput, fmt: (n: number) => string): string {
  const d = calcLineDiscount(line);
  if (!d.hasDiscount) return '';
  return d.mode === 'pct' ? `-${pctText(Math.min(d.value, 100))}` : `-${fmt(d.unitDiscount)}`;
}

/** Positionsdaten für order_items: discount = Rabatt der ganzen Position, Modus/Eingabe in raw_data. */
export function orderItemDiscountFields(line: LineDiscountInput) {
  const d = calcLineDiscount(line);
  return {
    discount: d.hasDiscount ? d.discountTotal : null,
    amount: d.lineTotal,
    line_discount: d.hasDiscount ? { mode: d.mode, value: d.value, unit_discount: d.unitDiscount } : null,
  };
}

export interface OrderItemLike {
  quantity?: unknown;
  rate?: unknown;
  discount?: unknown;
  raw_data?: { line_discount?: { mode?: unknown; value?: unknown } | null } | null;
}

/** Liest einen gespeicherten Auftragsposten (discount = Rabatt der ganzen Position) zurück. */
export function orderItemDiscount(item: OrderItemLike): LineDiscountResult {
  const quantity = num(item.quantity);
  const stored = item.raw_data?.line_discount;
  if (stored && lineDiscountMode(stored.mode) === 'pct') {
    return calcLineDiscount({ quantity, rate: item.rate, discount_mode: 'pct', discount_value: stored.value });
  }
  const total = Math.max(0, num(item.discount));
  const perUnit = quantity > 0 ? total / quantity : 0;
  return calcLineDiscount({ quantity, rate: item.rate, discount_mode: 'eur', discount_value: perUnit });
}

export function orderItemDiscountLabel(item: OrderItemLike, fmt: (n: number) => string): string {
  const d = orderItemDiscount(item);
  if (!d.hasDiscount) return '';
  return d.mode === 'pct' ? `-${pctText(Math.min(d.value, 100))}` : `-${fmt(d.unitDiscount)}`;
}
