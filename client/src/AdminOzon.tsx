import { useCallback, useEffect, useRef, useState } from "react";
import { productCards, type Product as CatalogProduct } from "./Catalog";
import SortList from "./SortList";

type State = {
  configured: boolean; running: boolean; updated: string | null; complete: string | null;
  products: { id: string; sku: string; title: string; offer: string; hidden: boolean; price: number | null;
    photo: string | null; commentLabel: string | null; variant: CatalogProduct["variant"] | null }[];
  runs: { finished: string; full_sync: boolean; error: string | null; count: number | null }[];
};

const date = (value: string | null) => value ? new Date(value).toLocaleString("ru-RU") : "ещё не было";

type Product = State["products"][number];

function Thumbnail({photo}: {photo: string | null}) {
  return <span className="ozon-thumb">
    {photo && <img key={photo} loading="lazy" src={"/api/products/images/" + photo} alt=""
      onError={e => { e.currentTarget.hidden = true; }} />}
  </span>;
}

function groupPrice(products: Product[]) {
  const prices = products.flatMap(p => p.price ? [p.price] : []);
  if (!prices.length) return "Без цены";
  const min = Math.min(...prices), max = Math.max(...prices);
  return (min === max ? "" : "от ") + min.toLocaleString("ru-RU") + " ₽";
}

const plural = new Intl.PluralRules("ru");
function variantCount(count: number) {
  const form = plural.select(count);
  return count + (form === "one" ? " вариант" : form === "few" ? " варианта" : " вариантов");
}

function CommentEditor({label, busy, save}: {
  label: string | null; busy: boolean; save: (label: string | null) => Promise<boolean>;
}) {
  const [enabled, setEnabled] = useState(!!label);
  const [text, setText] = useState(label ?? "");
  const [failed, setFailed] = useState(false);
  const next = enabled ? text.trim() : null;
  return <details className="comment-editor" onToggle={e => {
    if (e.currentTarget.open) {
      setEnabled(!!label);
      setText(label ?? "");
      setFailed(false);
    }
  }}>
    <summary>{label || "Комментарий"}</summary>
    <form onSubmit={async e => {
      e.preventDefault();
      if (busy || next === "" || next === label) return;
      const panel = e.currentTarget.closest("details");
      if (await save(next)) panel?.removeAttribute("open");
      else setFailed(true);
    }}>
      <label><input type="checkbox" checked={enabled} disabled={busy}
        onChange={e => setEnabled(e.target.checked)} />Обязательный комментарий</label>
      {enabled && <input className="admin-search" aria-label="Подпись поля" placeholder="Например, для какого тома?"
        required maxLength={120} value={text} disabled={busy} onChange={e => setText(e.target.value)} />}
      <button className="admin-primary" disabled={busy || next === "" || next === label}>Сохранить</button>
      {failed && <small role="alert">Не удалось сохранить</small>}
    </form>
  </details>;
}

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
        aria-label={"Цена сайта, ₽ — " + (product.variant?.label ?? product.title)} aria-invalid={!valid}
        onChange={e => { setDraft(e.target.value); setStatus(""); }} />
      <span>₽</span>
    </label>
    {draft !== undefined && value !== product.price &&
      <button className="admin-primary" disabled={busy || !valid}>Сохранить</button>}
    {!valid ? <small role="alert">От 0,01 ₽, до двух знаков после запятой</small> :
      status && <small role="status">{status}</small>}
  </form>;
}

function GroupEditor({products, group, close, onUnauthorized}: {
  products: Product[]; group: string; close: (saved: boolean) => void; onUnauthorized: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(() => products.filter(p => p.variant?.id === group)
    .sort((a, b) => a.variant!.position - b.variant!.position)
    .map(product => ({product, label: product.variant!.label})));
  const [title, setTitle] = useState(selected[0]?.product.variant?.title ?? "");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const chosen = new Set(selected.map(s => s.product.id));
  const options = products.filter(p => !chosen.has(p.id) && (!p.variant || p.variant.id === group) &&
    [p.title, p.offer, p.sku].some(s => s.toLowerCase().includes(search.trim().toLowerCase())));
  const labels = selected.map(s => s.label.trim().toLowerCase());
  const duplicate = new Set(labels).size !== labels.length;
  const valid = title.trim() && selected.length >= 2 && !duplicate && !labels.includes("");

  async function save(split: boolean) {
    if (busy || (!split && !valid)) return;
    if (split && !window.confirm("Разделить карточку на отдельные товары?")) return;
    setBusy(true);
    setError("");
    try {
      const members = split ? [] : selected.map(({product, label}) => ({id: product.id, label}));
      const response = await fetch("/api/admin/ozon/group", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({group: group || null, title, members})
      });
      if (response.status === 401) return onUnauthorized();
      if (response.status === 409) return setError("Список изменился. Откройте карточку заново.");
      if (!response.ok) throw new Error();
      close(true);
    } catch { setError("Не удалось сохранить карточку"); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="variant-dialog group-editor" aria-label="Варианты товара"
    onCancel={e => { if (busy) e.preventDefault(); }} onClose={() => close(false)}>
    <div className="admin-tools">
      <h2>{group ? "Варианты" : "Объединить товары"}</h2>
      <button className="admin-quiet" aria-label="Закрыть" disabled={busy} onClick={() => dialog.current?.close()}>✕</button>
    </div>
    <input className="admin-search" aria-label="Название карточки" placeholder="Название карточки" maxLength={180}
      value={title} onChange={e => setTitle(e.target.value)} />
    <div className="group-scroll">
      <SortList level="editor" items={selected} identify={s => s.product.id} label={s => s.label || s.product.title}
        disabled={busy} onMove={select}>
      {({product: p, label}, i) => <div className="group-choice">
        <button className="cover" aria-label={"На обложку — " + p.title} title={i ? "На обложку" : "Обложка"}
          aria-pressed={i === 0} onClick={() => select([selected[i], ...selected.filter((_, n) => n !== i)])}>
          {p.photo && <img src={"/api/products/images/" + p.photo} alt="" />}
        </button>
        <div><small>{p.title}</small>
          <input aria-label={"Вариант — " + p.title} placeholder="Название варианта" maxLength={60}
            value={label} onChange={e => select(selected.map((item, n) => n === i ? {...item, label: e.target.value} : item))} />
        </div>
        <button className="admin-quiet" aria-label={"Убрать — " + p.title}
          onClick={() => select(selected.filter((_, n) => n !== i))}>−</button>
      </div>}
      </SortList>
      <input className="admin-search" type="search" aria-label="Найти товар" placeholder="Найти товар"
        value={search} onChange={e => setSearch(e.target.value)} />
      {options.map(p => <button key={p.id} className="group-choice"
        onClick={() => {
          if (!selected.length && !title) setTitle(p.title.slice(0, 180));
          select([...selected, {product: p, label: (p.offer || p.sku).slice(0, 60)}]);
          setSearch("");
        }}>
        {p.photo ? <img loading="lazy" src={"/api/products/images/" + p.photo} alt="" /> : <span />}
        <span>{p.title}<small>{p.offer} · {p.sku}</small></span><span>＋</span>
      </button>)}
      {!options.length && !selected.length && <small>Нет доступных товаров</small>}
    </div>
    {(error || duplicate) && <small role="alert">{error || "Названия вариантов должны отличаться"}</small>}
    <footer>
      {group && <button className="admin-quiet" disabled={busy} onClick={() => void save(true)}>Разделить</button>}
      <button className="admin-primary" disabled={busy || !valid} onClick={() => void save(false)}>
        Сохранить · {selected.length}
      </button>
    </footer>
  </dialog>;
}

export default function AdminOzon({onUnauthorized}: {onUnauthorized: () => void}) {
  const [state, setState] = useState<State>();
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/admin/ozon", {signal});
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (signal?.aborted) return;
      setState(data);
      setError("");
    } catch {
      if (!signal?.aborted) setError("Не удалось загрузить состояние каталога.");
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (busy || dragging) return;
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => void load(controller.signal), state?.running ? 3000 : 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [load, busy, dragging, state?.running]);

  async function change(path: string, patch?: {hidden: boolean} | {price: number} | {commentLabel: string | null}) {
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
      if (!patch || "hidden" in patch) setActionError("Не удалось выполнить действие. Попробуйте ещё раз.");
      return false;
    } finally { setBusy(false); }
  }

  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<string>();
  const search = query.trim().toLowerCase();
  const cards = productCards(state?.products ?? []);
  const matches = (p: Product) => [p.title, p.offer, p.sku, p.variant?.title, p.variant?.label]
    .some(s => s?.toLowerCase().includes(search));
  const visible = cards.filter(([, members]) => members.some(matches));

  async function saveOrder(ids: string[], products: Product[], group: string | null = null) {
    if (!state || busy) return;
    setBusy(true);
    setActionError("");
    setState({...state, products});
    try {
      const response = await fetch("/api/admin/ozon/order", {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ids, group})
      });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) throw new Error();
    } catch {
      setState(state);
      setActionError("Не удалось сохранить порядок. Повторите попытку.");
    } finally { setBusy(false); }
  }

  function moveCards(next: typeof visible) {
    const shown = new Set(visible.map(([id]) => id));
    let index = 0;
    const ordered = cards.map(card => shown.has(card[0]) ? next[index++] : card);
    const idOf = (p: Product) => p.variant?.id ?? p.id;
    void saveOrder(ordered.map(([, members]) => idOf(members[0])), ordered.flatMap(([, members]) => members));
  }

  function moveVariants(group: string, next: Product[]) {
    const ids = next.map(p => p.id);
    const positions = new Map(ids.map((id, i) => [id, i]));
    const products = state!.products.map(p => p.variant?.id === group
      ? {...p, variant: {...p.variant, position: positions.get(p.id)!}} : p);
    void saveOrder(ids, products, group);
  }

  function row(p: Product) {
    return <div key={p.id} className="ozon-row">
      <Thumbnail photo={p.photo} />
      <div className="ozon-name" title={p.title}>{p.variant?.label ?? p.title}
        <small>{p.offer} · SKU {p.sku}</small>
        <CommentEditor label={p.commentLabel} busy={busy} save={commentLabel => change(p.id, {commentLabel})} />
        {(p.hidden || !p.price) && <small className="ozon-note">{p.hidden ? "Скрыт" : "Нужна цена для публикации"}</small>}
      </div>
      <PriceEditor product={p} busy={busy} save={price => change(p.id, {price})} />
      <button className="admin-quiet" disabled={busy || (p.hidden && !p.price)}
        onClick={() => void change(p.id, {hidden: !p.hidden})}>{p.hidden ? "Показать" : "Скрыть"}</button>
    </div>;
  }

  return <section className="ozon-panel">
    <div className="admin-tools">
      <h2>Товары <small>{state && cards.length}</small></h2>
      <button className="admin-primary" disabled={busy || !state?.products.length} onClick={() => setEditor("")}>
        Объединить
      </button>
      <button disabled={busy || !state?.configured || state.running} onClick={() => void change("sync")}>
        {state?.running ? "Обновление…" : "Обновить из Ozon"}
      </button>
    </div>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {actionError && <p role="alert" className="admin-error">{actionError}</p>}
    {!state && !error && <p>Загрузка…</p>}
    {state && <>
      {editor !== undefined && <GroupEditor products={state.products} group={editor} onUnauthorized={onUnauthorized}
        close={saved => { setEditor(undefined); if (saved) void load(); }} />}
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
      {!visible.length && <p>{search ? "Ничего не найдено" : "Товаров пока нет"}</p>}
      <SortList level="card" items={visible} identify={([id]) => id}
        label={([, members]) => members[0].variant?.title ?? members[0].title}
        disabled={busy} onDragging={setDragging} onMove={moveCards}>
      {([id, members]) => {
        const first = members[0];
        if (!first.variant) return row(first);
        return <details className="ozon-group" key={id}>
          <summary>
            <Thumbnail photo={first.photo} />
            <span className="ozon-name">{first.variant.title}
              <small>{variantCount(members.length)}</small>
            </span>
            <span className="group-price">{groupPrice(members)}</span>
          </summary>
          <div className="group-members">
            <SortList level="variant" items={members} identify={p => p.id} label={p => p.variant!.label}
              disabled={busy} onDragging={setDragging} onMove={next => moveVariants(id, next)}>
              {row}
            </SortList>
            <button className="group-link" disabled={busy} onClick={() => setEditor(id)}>Изменить группу</button>
          </div>
        </details>;
      }}
      </SortList>
    </>}
  </section>;
}
