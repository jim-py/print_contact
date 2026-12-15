import { useState } from "react";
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

function ProductCard({ product, onOpen }: ProductActions & { product: typeof products[number] }) {
  const { sku, title, price, oldPrice, photoCount } = product;
  const [photo, setPhoto] = useState(1);
  const href = `https://www.ozon.ru/product/${sku}/`;

  return (
    <article className="product-card" aria-label={title}>
      <div className="product-gallery">
        <img src={`/products/${sku}/${photo}.jpg?v=${product.photoVersion}`} alt={`${title}, фото ${photo}`} loading="lazy" />
        {photoCount > 1 && (
          <>
            <button type="button" aria-label="Предыдущее фото"
              onClick={() => setPhoto(photo === 1 ? photoCount : photo - 1)}>‹</button>
            <span aria-live="polite">{photo} / {photoCount}</span>
            <button type="button" aria-label="Следующее фото"
              onClick={() => setPhoto(photo % photoCount + 1)}>›</button>
          </>
        )}
      </div>
      <div className="product-price">
        <strong>{price.toLocaleString("ru-RU")} ₽</strong>
        {oldPrice > price && <s>{oldPrice.toLocaleString("ru-RU")} ₽</s>}
      </div>
      <h3>{title}</h3>
      <a href={href} target="_blank" rel="noreferrer" onClick={() => onOpen(href)}
        aria-label={`Открыть на Ozon — ${title}`}>На Ozon <span aria-hidden="true">↗</span></a>
    </article>
  );
}

export function ProductsSection({ onOpen }: ProductActions) {
  return (
    <section className="catalog-section" id="products" aria-labelledby="products-title">
      <h2 id="products-title">Товары</h2>
      <div className="product-grid">
        {products.map((product) => (
          <ProductCard key={product.sku} product={product} onOpen={onOpen} />
        ))}
      </div>
    </section>
  );
}
