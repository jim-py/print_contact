import { useEffect, useRef, useState } from "react";
import { Quantity, type Cart } from "./Cart";
import products from "./products.json";
import { Examples, examples } from "./Examples";

const priceGroups = [
  {
    title: "Фотопечать А6",
    gallery: examples.a6,
    rows: [["Матовая", "10 ₽"], ["Глянец", "12 ₽"], ["Сатин", "18 ₽"], ["Суперглянец", "20 ₽"]],
    note: "Фото с полями +2 ₽"
  },
  {
    title: "Фотопечать А4",
    gallery: examples.a4,
    rows: [["Матовая", "60 ₽"], ["Глянцевая", "80 ₽"], ["Сатиновая", "120 ₽"]]
  },
  {
    title: "Фотобук (сатиновый)",
    gallery: examples.photobook,
    rows: [["20 фото", "690 ₽"], ["30 фото", "890 ₽"], ["40 фото", "990 ₽"]]
  },
  {
    title: "Стикеры",
    gallery: examples.stickers,
    rows: [["А4", "85 ₽"], ["А5", "40 ₽"], ["Наклейки для трекера", "250 ₽"]]
  },
  {
    title: "Визитки",
    gallery: examples.cards,
    rows: [["Односторонние", "5 ₽/шт."], ["Двусторонние", "10 ₽/шт."], ["Дизайн", "от 1 000 ₽"]],
    note: "Стоимость дизайна зависит от сложности."
  }
];

export function PriceSection() {
  return (
    <section className="catalog-section" id="price" aria-labelledby="price-title">
      <h2 id="price-title">Прайс</h2>
      <div className="catalog-grid">
        {priceGroups.map(({ title, rows, note, gallery }) => (
          <article className="catalog-card" key={title}>
            <h3>{title}</h3>
            <dl className="price-list">
              {rows.map(([label, price]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{price}</dd>
                </div>
              ))}
            </dl>
            {note && <p>{note}</p>}
            <Examples title={title} items={gallery} />
          </article>
        ))}
        <article className="catalog-card">
          <h3>Трекер для раскрашивания</h3>
          <ol className="tracker-options">
            <li>Адаптивный трекер</li>
            <li>Адаптивный трекер, палитра для выкраски и наклейки к нужному тому</li>
          </ol>
          <Examples title="Наклейки для трекера" items={examples.tracker} />
        </article>
      </div>
    </section>
  );
}

type ProductActions = { onOpen: (href: string) => void };

export type Product = {
  variant?: {id: string; title: string; label: string; position: number};
  sku: string; title: string; price: number; oldPrice?: number; photos: string[];
  description?: string; offer?: string; commentLabel?: string;
};
const local: Product[] = products.map(p => ({
  ...p, sku: String(p.sku),
  photos: Array.from({length: p.photoCount}, (_, i) => `/products/${p.sku}/${i + 1}.jpg?v=${p.photoVersion}`)
}));

function descriptionText(html: string) {
  // Keep the seller's markup inert. Only plain text reaches React.
  const template = document.createElement("template");
  template.innerHTML = html;
  const content = template.content;
  content.querySelectorAll("script, style, noscript, iframe").forEach(node => node.remove());
  content.querySelectorAll("br").forEach(node => node.replaceWith("\n"));
  content.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, ul, ol").forEach(node => {
    node.before("\n");
    node.after("\n");
    if (node.tagName === "LI") node.prepend("• ");
  });
  return (content.textContent ?? "").replace(/[ \t]*\n\s*/g, "\n").trim();
}

function Gallery({product, open}: {product: Product; open?: () => void}) {
  const [photo, setPhoto] = useState(0);
  const count = product.photos.length;
  const picture = <img src={product.photos[photo]} alt={product.title + ", фото " + (photo + 1)} loading="lazy" />;
  return <div className="product-gallery">
    {open ? <button className="gallery-open" onClick={open} aria-label={"Открыть — " + product.title}>{picture}</button> : picture}
    {count > 1 && <>
      <button type="button" aria-label="Предыдущее фото" onClick={() => setPhoto((photo + count - 1) % count)}>‹</button>
      <span aria-live="polite">{photo + 1} / {count}</span>
      <button type="button" aria-label="Следующее фото" onClick={() => setPhoto((photo + 1) % count)}>›</button>
    </>}
  </div>;
}

function ProductCard({ variants, onOpen, cart }: ProductActions & { variants: Product[]; cart: Cart }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sku, choose] = useState("");
  const product = variants.find(p => p.sku === sku) ?? variants[0];
  const {title, price, oldPrice, photos} = product;
  const href = `https://www.ozon.ru/product/${product.sku}/`;
  const name = product.variant?.title ?? title;
  const key = product.sku + photos.join();
  const open = () => dialog.current?.showModal();
  const amount = <div className="product-price">
    <strong>{price.toLocaleString("ru-RU")} ₽</strong>
    {oldPrice !== undefined && oldPrice > price && <s>{oldPrice.toLocaleString("ru-RU")} ₽</s>}
  </div>;
  const actions = <div className="product-actions">
    <Quantity key={product.sku} product={product} cart={cart} />
    <a href={href} target="_blank" rel="noreferrer" onClick={() => onOpen(href)}
      aria-label={`Открыть на Ozon — ${title}`}>На Ozon <span aria-hidden="true">↗</span></a>
  </div>;
  return <article className="product-card" aria-label={name}>
    <Gallery key={key} product={product} open={open} />
    {amount}
    <h3><button className="product-name" onClick={open}>{name}</button></h3>
    {product.variant && <button className="variant-preview" onClick={open}>
      <span>{variants.slice(0, 3).map(p => <img alt="" key={p.sku} src={p.photos[0]} loading="lazy" />)}</span>
      <span>{product.variant.label} {variants.length > 1 && <b>+{variants.length - 1}</b>}</span>
    </button>}
    {actions}
    <dialog ref={dialog} className="variant-dialog product-view" aria-label={name}
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className="product-detail">
        <button className="product-close" aria-label="Закрыть" onClick={() => dialog.current?.close()}>✕</button>
        <Gallery key={key} product={product} />
        <div className="product-info">
          <h3>{name}</h3>
          {amount}
          {product.variant && <div className="variant-options" role="group" aria-label="Варианты">
            {variants.map(p => <button key={p.sku} aria-pressed={p.sku === product.sku} onClick={() => choose(p.sku)}>
              <img src={p.photos[0]} alt="" loading="lazy" />{p.variant?.label}
            </button>)}
          </div>}
          {actions}
          {product.description && <p>{product.description}</p>}
          {product.offer && <small>Артикул · {product.offer}</small>}
        </div>
      </div>
    </dialog>
  </article>;
}

export function productCards<T extends {sku: string; variant?: Product["variant"] | null}>(catalog: T[]) {
  const groups = new Map<string, T[]>();
  for (const product of catalog) {
    const id = product.variant?.id ?? product.sku;
    const variants: T[] = groups.get(id) ?? [];
    variants.push(product);
    groups.set(id, variants);
  }
  for (const variants of groups.values()) {
    variants.sort((a, b) => (a.variant?.position ?? 0) - (b.variant?.position ?? 0));
  }
  return Array.from(groups);
}

export function useCatalog() {
  const [catalog, setCatalog] = useState<Product[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/products", {signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])});
        if (response.status === 204) return setCatalog(local);
        if (!response.ok) throw new Error();
        const rows: Product[] = await response.json();
        setCatalog(rows.map(p => ({
          ...p,
          description: descriptionText(p.description ?? "") || local.find(item => item.sku === p.sku)?.description,
          photos: p.photos.map(hash => "/api/products/images/" + hash)
        })));
      } catch {
        if (!controller.signal.aborted) setCatalog(current => current ?? local);
      }
    }
    void refresh();
    const timer = setInterval(refresh, 900000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);
  return catalog;
}

export function ProductsSection({ onOpen, catalog, cart }: ProductActions & { catalog: Product[] | null; cart: Cart }) {
  return (
    <section className="catalog-section" id="products" aria-labelledby="products-title">
      <h2 id="products-title">Товары</h2>
      <div className="product-grid">
        {!catalog && <p>Загружаем товары…</p>}
        {catalog?.length === 0 && <p>Сейчас нет товаров для показа.</p>}
        {productCards(catalog ?? []).map(([id, variants]) => (
          <ProductCard key={id} variants={variants} onOpen={onOpen} cart={cart} />
        ))}
      </div>
    </section>
  );
}
