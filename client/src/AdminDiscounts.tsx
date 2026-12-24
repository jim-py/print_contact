import { useEffect, useState, type FormEvent } from "react";
import { money } from "./Cart";

type Rule = {code: string; kind: "percent" | "fixed"; amount: number; starts: string | null; ends: string | null};
const endpoint = "/api/admin/discounts";
const date = (value: string) => value.split("-").reverse().join(".");

export default function AdminDiscounts({onUnauthorized}: {onUnauthorized: () => void}) {
  const [rules, setRules] = useState<Rule[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(true);
  const [start, setStart] = useState("");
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

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const amount = Math.round(Number(fields.value) * (percent ? 1 : 100));
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({code: String(fields.code).trim(), kind: percent ? "percent" : "fixed",
          amount, starts: fields.starts, ends: fields.ends})
      });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) {
        setError(response.status === 409 ? "Такой код уже существует" : "Проверьте код, скидку и даты");
        return;
      }
      const rule = await response.json() as Rule;
      setRules(list => [rule, ...(list ?? [])]);
      form.reset();
      setStart("");
      setPercent(true);
    } catch { setError("Не удалось создать промокод"); }
    finally { setBusy(false); }
  }

  return <section>
    <h2>Промокоды</h2>
    <form className="discount-form" onSubmit={create}>
      <label>Промокод<input name="code" maxLength={32} placeholder="Создать автоматически"
        pattern="[A-Za-zА-Яа-яЁё0-9_\-]{1,32}" title="Буквы, цифры, дефис или подчёркивание" /></label>
      <label>Скидка<span>
        <input type="number" name="value" required min={percent ? 1 : 0.01} max={percent ? 99 : 21474836.47}
          step={percent ? 1 : 0.01} placeholder={percent ? "10" : "200"} />
        <select aria-label="Тип скидки" value={percent ? "percent" : "fixed"}
          onChange={e => setPercent(e.target.value === "percent")}>
          <option value="percent">%</option><option value="fixed">₽</option>
        </select>
      </span></label>
      <label>Начало<input type="date" name="starts" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>Окончание<input type="date" name="ends" min={start} /></label>
      <button className="admin-primary" disabled={busy || !rules}>{busy ? "Создание…" : "Создать"}</button>
    </form>
    {error && <p className="admin-error" role="alert">{error}</p>}
    <div aria-live="polite">
      {rules?.map(rule => <div key={rule.code} className="discount-row">
        <strong>{rule.code}</strong>
        <small>{[rule.starts && "с " + date(rule.starts), rule.ends && "по " + date(rule.ends)].filter(Boolean).join(" ") || "Бессрочно"}</small>
        <b>−{rule.kind === "percent" ? rule.amount + "%" : money(rule.amount)}</b>
      </div>)}
    </div>
  </section>;
}
