import { useCallback, useEffect, useState } from "react";

type State = {
  configured: boolean; running: boolean; updated: string | null; complete: string | null;
  products: { id: string; sku: string; title: string; offer: string; hidden: boolean; price: number | null; photo: string | null }[];
  runs: { finished: string; full_sync: boolean; error: string | null; count: number | null }[];
};

const date = (value: string | null) => value ? new Date(value).toLocaleString("ru-RU") : "ещё не было";

type Product = State["products"][number];

function PriceEditor({product, busy, save}: {
  product: Product; busy: boolean; save: (price: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string>();
  const [status, setStatus] = useState("");
  const text = draft ?? String(product.price ?? "").replace(".", ",");
  const value = Number(text.trim().replace(",", "."));
  const valid = /^\d{1,10}(?:[.,]\d{1,2})?$/.test(text.trim()) && value > 0;
  return <form className="ozon-price" onSubmit={async e => {
    e.preventDefault();
    if (!valid || busy || value === product.price) return;
    setStatus("");
    if (await save(value)) {
      setDraft(undefined);
      setStatus("Сохранено");
    } else setStatus("Не удалось сохранить цену");
  }}>
    <label>
      <input inputMode="decimal" autoComplete="off" disabled={busy} value={text} placeholder="Цена"
        aria-label={"Цена сайта, ₽ — " + product.title} aria-invalid={!valid}
        onChange={e => { setDraft(e.target.value); setStatus(""); }} />
      <span>₽</span>
    </label>
    {draft !== undefined && value !== product.price &&
      <button className="admin-primary" disabled={busy || !valid}>Сохранить</button>}
    {!valid ? <small role="alert">От 0,01 ₽, до двух знаков после запятой</small> :
      status && <small role="status">{status}</small>}
  </form>;
}

export default function AdminOzon({onUnauthorized}: {onUnauthorized: () => void}) {
  const [state, setState] = useState<State>();
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/admin/ozon", {signal});
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) throw new Error();
      setState(await response.json());
      setError("");
    } catch {
      if (!signal?.aborted) setError("Не удалось загрузить состояние каталога.");
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => void load(controller.signal), state?.running ? 3000 : 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [load, busy, state?.running]);

  async function change(path: string, patch?: {hidden: boolean} | {price: number}) {
    setActionError("");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/ozon/" + path, {
        method: patch ? "PATCH" : "POST",
        headers: {"Content-Type": "application/json"}, body: JSON.stringify(patch ?? {})
      });
      if (response.status === 401) { onUnauthorized(); return false; }
      if (!response.ok) throw new Error();
      if (patch) setState(current => current && {...current,
        products: current.products.map(p => p.id === path ? {...p, ...patch} : p)});
      return true;
    } catch {
      if (!patch || !("price" in patch)) setActionError("Не удалось выполнить действие. Попробуйте ещё раз.");
      return false;
    } finally { setBusy(false); }
  }

  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const products = state?.products.filter(p => [p.title, p.offer, p.sku].some(s => s.toLowerCase().includes(search)));

  return <section className="ozon-panel">
    <div className="admin-tools">
      <h2>Товары <small>{state?.products.length}</small></h2>
      <button disabled={busy || !state?.configured || state.running} onClick={() => void change("sync")}>
        {state?.running ? "Обновление…" : "Обновить из Ozon"}
      </button>
    </div>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {actionError && <p role="alert" className="admin-error">{actionError}</p>}
    {!state && !error && <p>Загрузка…</p>}
    {state && <>
      {!state.configured && <p>Подключите Ozon в настройках сервера.</p>}
      {!state.updated && <p>На сайте пока отображается исходный каталог.</p>}
      {state.runs[0]?.error && <p className="admin-error" role="alert">{state.runs[0].error}</p>}
      <details className="ozon-history">
        <summary>Синхронизация · {date(state.updated)}</summary>
        <p>Список обновляется каждые 15 минут, весь каталог — каждые 6 часов. Цены сайта сохраняются.</p>
        <p>Полная загрузка — {date(state.complete)}</p>
        {state.runs.map(run => <p key={run.finished}>{date(run.finished)} · {run.full_sync ? "Полная" : "Список"} · {run.error ?? `Товаров — ${run.count}`}</p>)}
      </details>
      <input className="admin-search" type="search" aria-label="Поиск товаров" placeholder="Название, артикул или SKU"
        value={query} onChange={e => setQuery(e.target.value)} />
      {!products?.length && <p>{search ? "Ничего не найдено" : "Товаров пока нет"}</p>}
      {products?.map(p => <div key={p.id} className="ozon-row">
        <div className="ozon-thumb">
          {p.photo && <img key={p.photo} loading="lazy" src={"/api/products/images/" + p.photo} alt=""
            onError={e => { e.currentTarget.hidden = true; }} />}
        </div>
        <div className="ozon-name">{p.title}
          <small>{p.offer} · SKU {p.sku}</small>
          {(p.hidden || !p.price) && <small className="ozon-note">{p.hidden ? "Скрыт" : "Нужна цена для публикации"}</small>}
        </div>
        <PriceEditor product={p} busy={busy} save={price => change(p.id, {price})} />
        <button className="admin-quiet" disabled={busy || (p.hidden && !p.price)}
          onClick={() => void change(p.id, {hidden: !p.hidden})}>{p.hidden ? "Показать" : "Скрыть"}</button>
      </div>)}
    </>}
  </section>;
}
