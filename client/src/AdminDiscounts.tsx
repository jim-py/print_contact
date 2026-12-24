import { useEffect, useRef, useState, type FormEvent } from "react";
import { money } from "./Cart";

type Rule = {
  id: string; code: string; kind: "percent" | "fixed"; amount: number; starts: string | null; ends: string | null;
  singleUse: boolean; usage?: "paid" | "awaiting_payment" | null;
};
const endpoint = "/api/admin/discounts";
const date = (value: string) => value.split("-").reverse().join(".");

export default function AdminDiscounts({onUnauthorized}: {onUnauthorized: () => void}) {
  const [rules, setRules] = useState<Rule[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(true);
  const [start, setStart] = useState("");
  const [editing, setEditing] = useState<Rule>();
  const codeField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) codeField.current?.focus(); }, [editing]);

  function edit(rule?: Rule) {
    setEditing(rule);
    setStart(rule?.starts ?? "");
    setPercent(rule?.kind !== "fixed");
    setError("");
  }
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, {signal: controller.signal}).then(async res => {
      if (res.status === 401) return onUnauthorized();
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!controller.signal.aborted) setRules(data);
    }).catch(() => { if (!controller.signal.aborted) setError("Не удалось загрузить промокоды"); });
    return () => controller.abort();
  }, [onUnauthorized]);

  async function remove(rule: Rule) {
    if (busy || !window.confirm(`Удалить промокод «${rule.code}»? Уже оформленные заказы сохранятся.`)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint + "/" + rule.id, {method: "DELETE"});
      if (response.status === 401) return onUnauthorized();
      if (!response.ok && response.status !== 404) throw new Error();
      setRules(list => list?.filter(r => r.id !== rule.id));
      if (editing?.id === rule.id) edit();
    } catch { setError("Не удалось удалить промокод"); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const amount = Math.round(Number(fields.value) * (percent ? 1 : 100));
    setBusy(true);
    setError("");
    try {
      const response = await fetch(editing ? endpoint + "/" + editing.id : endpoint, {
        method: editing ? "PUT" : "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({code: String(fields.code).trim(), kind: percent ? "percent" : "fixed",
          amount, starts: fields.starts, ends: fields.ends, singleUse: fields.singleUse === "on"})
      });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) {
        setError(response.status === 409 ? "Такой код уже существует" : response.status === 404 ?
          "Промокод уже удалён. Обновите список." : "Проверьте код, скидку и даты");
        return;
      }
      const rule = await response.json() as Rule;
      setRules(list => editing ? list?.map(r => r.id === editing.id ? rule : r) : [rule, ...(list ?? [])]);
      if (!editing) form.reset();
      edit();
    } catch { setError("Не удалось сохранить промокод"); }
    finally { setBusy(false); }
  }

  return <section>
    <div className="admin-tools">
      <h2>{editing ? "Изменить промокод" : "Промокоды"}</h2>
      {editing && <button className="admin-quiet" disabled={busy} onClick={() => edit()}>Отмена</button>}
    </div>
    <form key={editing?.id ?? ""} className="discount-form" onSubmit={save}>
      <label>Промокод<input ref={codeField} name="code" defaultValue={editing?.code} required={!!editing}
        maxLength={32} placeholder={editing ? "Код" : "Создать автоматически"}
        pattern="[A-Za-zА-Яа-яЁё0-9_\-]{1,32}" title="Буквы, цифры, дефис или подчёркивание" /></label>
      <label>Скидка<span>
        <input type="number" name="value" required min={percent ? 1 : 0.01} max={percent ? 99 : 21474836.47}
          defaultValue={editing && (editing.kind === "percent" ? editing.amount : editing.amount / 100)}
          step={percent ? 1 : 0.01} placeholder={percent ? "10" : "200"} />
        <select aria-label="Тип скидки" value={percent ? "percent" : "fixed"}
          onChange={e => setPercent(e.target.value === "percent")}>
          <option value="percent">%</option><option value="fixed">₽</option>
        </select>
      </span></label>
      <label>Начало<input type="date" name="starts" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>Окончание<input type="date" name="ends" min={start} defaultValue={editing?.ends ?? ""} /></label>
      <label className="discount-once"><input type="checkbox" name="singleUse" defaultChecked={editing?.singleUse} />Одноразовый</label>
      <button className="admin-primary" disabled={busy || !rules}>{busy ? "Подождите…" : editing ? "Сохранить" : "Создать"}</button>
    </form>
    {error && <p className="admin-error" role="alert">{error}</p>}
    <div aria-live="polite">
      {rules?.map(rule => <div key={rule.id} className="discount-row">
        <strong>{rule.code}
          {rule.singleUse && <small>{rule.usage === "paid" ? "Использован" :
            rule.usage === "awaiting_payment" ? "Зарезервирован" : "Одноразовый"}</small>}
        </strong>
        <small>{[rule.starts && "с " + date(rule.starts), rule.ends && "по " + date(rule.ends)].filter(Boolean).join(" ") || "Бессрочно"}</small>
        <b>−{rule.kind === "percent" ? rule.amount + "%" : money(rule.amount)}</b>
        <div className="discount-actions">
          <button className="admin-quiet" disabled={busy} onClick={() => edit(rule)}>Изменить</button>
          <button className="admin-quiet" disabled={busy} onClick={() => void remove(rule)}>Удалить</button>
        </div>
      </div>)}
    </div>
  </section>;
}
