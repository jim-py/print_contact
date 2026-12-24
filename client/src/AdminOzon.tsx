import { useCallback, useEffect, useState } from "react";

type State = {
  configured: boolean; running: boolean; updated: string | null; complete: string | null;
  products: { id: string; sku: string; title: string; offer: string; hidden: boolean; price: number | null }[];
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
    <label>Цена сайта, ₽
      <input inputMode="decimal" autoComplete="off" disabled={busy} value={text}
        aria-label={"Цена сайта, ₽ — " + product.title} aria-invalid={!valid}
        onChange={e => { setDraft(e.target.value); setStatus(""); }} />
    </label>
    <button disabled={busy || !valid || value === product.price}>Сохранить</button>
    {!valid ? <small role="alert">Укажите цену от 0,01 ₽, до двух знаков после запятой.</small> :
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

  return <section className="ozon-panel">
    <h2>Синхронизация Ozon</h2>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {actionError && <p role="alert" className="admin-error">{actionError}</p>}
    {!state && !error && <p>Загрузка…</p>}
    {state && <>
      {!state.configured && <p>Для подключения задайте OZON_CLIENT_ID и OZON_API_KEY на сервере и перезапустите его.</p>}
      <p>Список товаров обновляется каждые 15 минут, весь каталог — каждые 6 часов.</p>
      <p>Последнее обновление — {date(state.updated)}<br/>Полная загрузка — {date(state.complete)}</p>
      {!state.updated && <p>На сайте пока отображается исходный каталог.</p>}
      {state.runs[0]?.error && <p className="admin-error" role="alert">{state.runs[0].error}</p>}
      <button disabled={busy || state.running || !state.configured} onClick={() => void change("sync")}>
        {state.running ? "Обновление…" : "Обновить весь каталог"}
      </button>
      <details>
        <summary>Журнал синхронизации</summary>
        {state.runs.length === 0 && <p>Запусков пока нет.</p>}
        {state.runs.map(run => <p key={run.finished}>{date(run.finished)} · {run.full_sync ? "Полная" : "Список товаров"} · {run.error ?? `Товаров — ${run.count}`}</p>)}
      </details>
      <h3>На сайте {state.products.filter(p => !p.hidden && p.price).length} из {state.products.length} загруженных товаров</h3>
      <p>Цена берётся из Ozon только при первом импорте. Меняйте её здесь — синхронизация сохранит ваши цены.</p>
      {state.products.map(p => <div key={p.id} className="ozon-row">
        <div>{p.title}
          <small>{p.offer} · SKU {p.sku}{p.hidden ? " · Скрыт" : !p.price ? " · Нужна цена для публикации" : ""}</small>
        </div>
        <PriceEditor product={p} busy={busy} save={price => change(p.id, {price})} />
        <button disabled={busy || (p.hidden && !p.price)} onClick={() => void change(p.id, {hidden: !p.hidden})}>{p.hidden ? "Показать" : "Скрыть"}</button>
      </div>)}
    </>}
  </section>;
}
