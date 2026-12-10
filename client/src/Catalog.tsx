const priceGroups = [
  {
    title: "Фотопечать А6",
    rows: [["Матовая", "10 ₽"], ["Глянец", "12 ₽"], ["Сатин", "18 ₽"], ["Суперглянец", "20 ₽"]],
    note: "Фото с полями +2 ₽"
  },
  {
    title: "Фотопечать А4",
    rows: [["Матовая", "60 ₽"], ["Глянцевая", "80 ₽"], ["Сатиновая", "120 ₽"]]
  },
  {
    title: "Фотобук (сатиновый)",
    rows: [["20 фото", "690 ₽"], ["30 фото", "890 ₽"], ["40 фото", "990 ₽"]]
  },
  {
    title: "Стикеры",
    rows: [["А4", "85 ₽"], ["А5", "40 ₽"], ["Наклейки для трекера", "250 ₽"]]
  },
  {
    title: "Визитки",
    rows: [["Односторонние", "5 ₽/шт."], ["Двусторонние", "10 ₽/шт."], ["Дизайн", "от 1 000 ₽"]],
    note: "Стоимость дизайна зависит от сложности."
  }
];

const products = [
  { title: "Сатиновый фотобук", detail: "На 20, 30 или 40 фото", price: "от 690 ₽" },
  { title: "Трекер для раскрашивания", detail: "Адаптивный трекер или набор с палитрой и наклейками" },
  { title: "Наклейки для трекера", detail: "К нужному тому", price: "250 ₽" }
];

export function PriceSection() {
  return (
    <section className="catalog-section" id="price" aria-labelledby="price-title">
      <h2 id="price-title">Прайс</h2>
      <div className="catalog-grid">
        {priceGroups.map(({ title, rows, note }) => (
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
          </article>
        ))}
        <article className="catalog-card">
          <h3>Трекер для раскрашивания</h3>
          <ol className="tracker-options">
            <li>Адаптивный трекер</li>
            <li>Адаптивный трекер, палитра для выкраски и наклейки к нужному тому</li>
          </ol>
        </article>
      </div>
    </section>
  );
}

export function ProductsSection() {
  return (
    <section className="catalog-section" id="products" aria-labelledby="products-title">
      <h2 id="products-title">Товары</h2>
      <div className="catalog-grid">
        {products.map(({ title, detail, price }) => (
          <article className="catalog-card product-card" key={title}>
            <h3>{title}</h3>
            <p>{detail}</p>
            {price && <strong>{price}</strong>}
          </article>
        ))}
      </div>
    </section>
  );
}
