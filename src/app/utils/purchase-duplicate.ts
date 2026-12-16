// Detecta si la compra que se está por cargar se parece a una que ya se cargó, para avisar antes de sumar dos veces.

interface PastMovement {
  stockItemId: string;
  type: string;
  quantity: number;
  supplier: string;
  createdBy: string;
  createdAt: string;
}

export interface PastPurchase {
  date: Date;
  by: string;
  supplier: string;
  lines: { stockItemId: string; quantity: number }[];
}

export interface DuplicateMatch {
  purchase: PastPurchase;
  matched: number;
  total: number;
}

const DAY = 24 * 60 * 60 * 1000;
// Una lista se busca en el último mes. Un solo renglón igual es más común, así que solo avisa si fue en los últimos dos días.
const LIST_WINDOW = 30 * DAY;
const SINGLE_WINDOW = 2 * DAY;
const MIN_SIMILARITY = 0.7;

/** Los movimientos de compra, agrupados en compras: los renglones de una misma factura se guardan juntos. */
export function groupPurchases(movements: PastMovement[]): PastPurchase[] {
  const sorted = movements
    .filter((m) => m.type === 'PURCHASE')
    .map((m) => ({ ...m, time: new Date(m.createdAt).getTime() }))
    .sort((a, b) => a.time - b.time);
  const out: PastPurchase[] = [];
  let last = -Infinity;
  for (const m of sorted) {
    let current = out[out.length - 1];
    if (!current || m.time - last > 60_000 || current.by !== m.createdBy || current.supplier !== m.supplier) {
      current = { date: new Date(m.time), by: m.createdBy, supplier: m.supplier, lines: [] };
      out.push(current);
    }
    current.lines.push({ stockItemId: m.stockItemId, quantity: m.quantity });
    last = m.time;
  }
  return out.reverse();
}

/** La compra anterior que más se parece: mismo insumo y misma cantidad en al menos el 70 % de los renglones. */
export function findDuplicate(past: PastPurchase[], lines: { stockItemId: string | null; quantity: number | null }[], now = Date.now()): DuplicateMatch | null {
  if (!lines.length) return null;
  let best: DuplicateMatch | null = null;
  for (const purchase of past) {
    const age = now - purchase.date.getTime();
    if (age > (lines.length === 1 ? SINGLE_WINDOW : LIST_WINDOW)) continue;
    if (lines.length === 1 && purchase.lines.length !== 1) continue;
    const left = [...purchase.lines];
    let matched = 0;
    for (const l of lines) {
      const i = left.findIndex((p) => p.stockItemId === l.stockItemId && l.quantity !== null && Math.abs(p.quantity - l.quantity) < 0.001);
      if (i >= 0) {
        left.splice(i, 1);
        matched++;
      }
    }
    if (!matched || matched / lines.length < MIN_SIMILARITY) continue;
    if (!best || matched > best.matched) best = { purchase, matched, total: lines.length };
  }
  return best;
}
