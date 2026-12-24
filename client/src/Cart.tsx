import { useEffect, useState } from "react";
import type { Product } from "./Catalog";

export const storageKey = "litera.cart.v1";
type Counts = Record<string, number>;

type Pending = {key: string; remaining: Counts};
export function pending(): Pending | undefined {
  try { return JSON.parse(localStorage.getItem(storageKey) ?? "{}").pending; }
  catch { return undefined; }
}

// Keep the payment snapshot and quantities in one atomic storage write.
export function saveCart(counts: Counts, payment: Pending | null | undefined = pending()) {
  if (payment) {
    for (const sku of Object.keys(payment.remaining))
      payment.remaining[sku] = Math.min(payment.remaining[sku], counts[sku] ?? 0);
  }
  localStorage.setItem(storageKey, JSON.stringify({...counts, pending: payment || undefined}));
}

export function finishPayment(key: string, items: {sku: string; quantity: number}[]) {
  const payment = pending();
  if (payment?.key !== key) return;
  const counts = readCart();
  for (const {sku, quantity} of items) {
    counts[sku] = (counts[sku] ?? 0) - Math.min(payment.remaining[sku] ?? 0, quantity);
    if (counts[sku] <= 0) delete counts[sku];
  }
  saveCart(counts, null);
}

export function readCart(): Counts {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    const counts: Counts = {};
    for (const [sku, count] of Object.entries(saved)) {
      if (/^\d+$/.test(sku) && typeof count === "number" && Number.isSafeInteger(count) && count > 0)
        counts[sku] = count;
    }
    return counts;
  } catch {
    return {};
  }
}

function unitPrice(price: number) {
  const [rubles, cents = ""] = String(price).split(".");
  return Number(rubles + cents.padEnd(2, "0").slice(0, 2));
}

function limit(count: number) {
  return Math.max(0, Math.min(count, 999));
}

export function useCart(catalog: Product[] | null) {
  const [counts, setCounts] = useState(readCart);
  useEffect(() => {
    const refresh = () => setCounts(readCart());
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);

  function quantity(product: Product) {
    return limit(counts[product.sku] ?? 0);
  }

  function change(product: Product, delta: number) {
    const next = {...counts};
    const count = limit(quantity(product) + delta);
    if (count) next[product.sku] = count;
    else delete next[product.sku];
    try { saveCart(next); } catch { /* Storage is disabled. */ }
    setCounts(next);
  }

  const items = (catalog ?? []).filter(p => quantity(p) > 0).map(product => ({
    product, subtotal: unitPrice(product.price) * quantity(product)
  }));
  const total = items.reduce((sum, item) => sum + item.subtotal, 0);
  return { items, counts, quantity, change, total, loading: !catalog };
}

export type Cart = ReturnType<typeof useCart>;
export const money = (kopecks: number) => (kopecks / 100).toLocaleString("ru-RU") + " ₽";

function CartIcon() {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 3h2.5l2.7 12a2 2 0 0 0 2 1.5h8.4a2 2 0 0 0 1.9-1.5L22 7H5.5" />
    <circle cx="9" cy="20.5" r="1" /><circle cx="18" cy="20.5" r="1" />
  </svg>;
}

export function Quantity({product, cart}: {product: Product; cart: Cart}) {
  const count = cart.quantity(product);
  const [draft, setDraft] = useState<string>();
  if (!count) return <button className="cart-add" type="button" aria-label={`В корзину — ${product.title}`}
    onClick={() => cart.change(product, 1)}>В корзину</button>;
  return <div className="cart-stepper" role="group" aria-label={product.title}>
    <button type="button" aria-label="Уменьшить количество" onClick={() => cart.change(product, -1)}>−</button>
    <input aria-label={"Количество — " + product.title} inputMode="numeric" autoComplete="off"
      value={draft ?? count} onFocus={e => e.currentTarget.select()} onBlur={() => setDraft(undefined)}
      onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
      }}
      onChange={e => {
        const text = e.target.value;
        if (!/^\d{0,3}$/.test(text)) return;
        setDraft(text);
        if (Number(text) > 0) cart.change(product, Number(text) - count);
      }} />
    <button type="button" aria-label="Увеличить количество" disabled={count >= 999}
      onClick={() => cart.change(product, 1)}>+</button>
  </div>;
}

export function CartButton({cart}: {cart: Cart}) {
  const count = cart.items.reduce((n, item) => n + cart.quantity(item.product), 0);
  return <button type="button" className="cart-trigger" aria-label={"Корзина, товаров " + count + ", " + money(cart.total)}
    onClick={() => location.assign("/cart")}>
    <CartIcon /><span aria-live="polite">{count > 0 && count + " · "}{money(cart.total)}</span>
  </button>;
}

export function CartItems({cart}: {cart: Cart}) {
  return <div className="cart-items">
    {cart.items.map(({product, subtotal}) => (
      <article className="cart-item" key={product.sku}>
        <img src={product.photos[0]} alt="" />
        <div>
          <span>{product.title}</span>
          <small>{money(unitPrice(product.price))} за шт.</small>
          <div className="cart-line">
            <Quantity product={product} cart={cart} />
            <strong>{money(subtotal)}</strong>
          </div>
        </div>
        <button className="cart-remove" type="button" aria-label={`Удалить — ${product.title}`}
          onClick={() => cart.change(product, -cart.quantity(product))}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
          </svg>
        </button>
      </article>
    ))}
  </div>;
}
