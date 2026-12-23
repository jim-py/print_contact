import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Product } from "./Catalog";
import { deliveryFee } from "./config";

const storageKey = "litera.cart.v1";
type Counts = Record<string, number>;

function readCart(): Counts {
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

function limit(product: Product, count: number) {
  return Math.max(0, Math.min(count, product.stock ?? Number.MAX_SAFE_INTEGER));
}

export function useCart(catalog: Product[] | null) {
  const [counts, setCounts] = useState(readCart);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(counts));
    } catch {
      // The cart remains usable in memory when storage is disabled.
    }
  }, [counts]);

  function quantity(product: Product) {
    return limit(product, counts[product.sku] ?? 0);
  }

  function change(product: Product, delta: number) {
    setCounts(previous => {
      const next = {...previous};
      const current = limit(product, previous[product.sku] ?? 0);
      const count = limit(product, current + delta);
      if (count) next[product.sku] = count;
      else delete next[product.sku];
      return next;
    });
  }

  const items = (catalog ?? []).filter(p => quantity(p) > 0).map(product => ({
    product, subtotal: Math.round(product.price * 100) * quantity(product)
  }));
  const total = items.reduce((sum, item) => sum + item.subtotal, 0);
  return { items, quantity, change, total, loading: !catalog };
}

export type Cart = ReturnType<typeof useCart>;
const money = (kopecks: number) => (kopecks / 100).toLocaleString("ru-RU") + " ₽";

function CartIcon() {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 3h2.5l2.7 12a2 2 0 0 0 2 1.5h8.4a2 2 0 0 0 1.9-1.5L22 7H5.5" />
    <circle cx="9" cy="20.5" r="1" /><circle cx="18" cy="20.5" r="1" />
  </svg>;
}

export function Quantity({product, cart}: {product: Product; cart: Cart}) {
  const count = cart.quantity(product);
  if (!count) return <button className="cart-add" type="button" aria-label={`В корзину — ${product.title}`}
    onClick={() => cart.change(product, 1)}>В корзину</button>;
  return <div className="cart-stepper" role="group" aria-label={product.title}>
    <button type="button" aria-label="Уменьшить количество" onClick={() => cart.change(product, -1)}>−</button>
    <span aria-live="polite">{count}</span>
    <button type="button" aria-label="Увеличить количество" disabled={count === product.stock}
      onClick={() => cart.change(product, 1)}>+</button>
  </div>;
}

export function CartButton({cart}: {cart: Cart}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const total = money(cart.total);
  return <>
    <button type="button" className="cart-trigger" aria-haspopup="dialog" aria-label={`Корзина, ${total}`}
      onClick={() => dialog.current?.showModal()}>
      <CartIcon /><span aria-live="polite">{total}</span>
    </button>
    {createPortal(<dialog className="cart-dialog" ref={dialog} aria-labelledby="cart-title"
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className="cart-panel">
        <header>
          <h2 id="cart-title">Корзина</h2>
          <button type="button" className="cart-close" aria-label="Закрыть" onClick={() => dialog.current?.close()}>×</button>
        </header>
        {cart.items.length === 0 ? <div className="cart-empty">
          <p>{cart.loading ? "Загрузка…" : "Корзина пуста"}</p>
          <a href="#products" onClick={() => dialog.current?.close()}>К товарам</a>
        </div> : <>
          <div className="cart-items">
            {cart.items.map(({product, subtotal}) => (
              <article className="cart-item" key={product.sku}>
                <img src={product.photos[0]} alt="" />
                <div>
                  <span>{product.title}</span>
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
          </div>
          <footer>Товары <strong aria-live="polite">{total}</strong></footer>
          <a className="cart-delivery" href="/delivery">Самовывоз или доставка за {deliveryFee} ₽ →</a>
        </>}
      </div>
    </dialog>, document.body)}
  </>;
}
