import { useCallback, useEffect, useState } from "react";

type State = {
  configured: boolean; running: boolean; updated: string | null; complete: string | null;
  products: { id: string; sku: string; title: string; offer: string; hidden: boolean; stock: number; price: number }[];
  runs: { finished: string; full_sync: boolean; error: string | null; count: number | null }[];
};

const date = (value: string | null) => value ? new Date(value).toLocaleString("ru-RU") : "ещё не было";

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

  async function change(path: string, hidden?: boolean) {
    setActionError("");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/ozon/" + path, {
        method: hidden === undefined ? "POST" : "PATCH",
        headers: {"Content-Type": "application/json"}, body: JSON.stringify({hidden})
      });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) throw new Error();
    } catch {
      setActionError("Не удалось выполнить действие. Проверьте состояние синхронизации.");
    } finally { setBusy(false); }
  }

  return <section className="ozon-panel">
    <h2>Синхронизация Ozon</h2>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {actionError && <p role="alert" className="admin-error">{actionError}</p>}
    {!state && !error && <p>Загрузка…</p>}
    {state && <>
      {!state.configured && <p>Для подключения задайте OZON_CLIENT_ID и OZON_API_KEY на сервере и перезапустите его.</p>}
      <p>Цены и остатки обновляются каждые 15 минут, весь каталог — каждые 6 часов.</p>
      <p>Последнее обновление — {date(state.updated)}<br/>Полная загрузка — {date(state.complete)}</p>
      {!state.updated && <p>На сайте пока отображается исходный каталог.</p>}
      {state.runs[0]?.error && <p className="admin-error" role="alert">{state.runs[0].error}</p>}
      <button disabled={busy || state.running || !state.configured} onClick={() => void change("sync")}>
        {state.running ? "Обновление…" : "Обновить весь каталог"}
      </button>
      <details>
        <summary>Журнал синхронизации</summary>
        {state.runs.length === 0 && <p>Запусков пока нет.</p>}
        {state.runs.map(run => <p key={run.finished}>{date(run.finished)} · {run.full_sync ? "Полная" : "Цены и остатки"} · {run.error ?? `Товаров — ${run.count}`}</p>)}
      </details>
      <h3>На сайте {state.products.filter(p => !p.hidden).length} из {state.products.length} загруженных товаров</h3>
      {state.products.map(p => <div key={p.id} className="ozon-row">
        <div>{p.title}
          <small>{p.offer} · SKU {p.sku} · {p.price.toLocaleString("ru-RU")} ₽ · Остаток {p.stock} шт.</small>
        </div>
        <button disabled={busy} onClick={() => void change(p.id, !p.hidden)}>{p.hidden ? "Показать" : "Скрыть"}</button>
      </div>)}
    </>}
  </section>;
}
