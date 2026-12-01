import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { contactLabels, type ContactType } from "./config";

type Activity = {
  ip: string | null;
  timestamp: string;
  contact: ContactType | null;
};

type ActivityKind = "visits" | "clicks";

const timeZone = "Europe/Moscow";
const monthParts = new Intl.DateTimeFormat("en", { year: "numeric", month: "numeric", timeZone });
const monthLabel = new Intl.DateTimeFormat("ru-RU", { year: "numeric", month: "long", timeZone });
const visitDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "medium", timeZone });

function monthIndex(date: Date) {
  const parts = monthParts.formatToParts(date);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return year * 12 + month - 1;
}

function ActivityTable({ entries }: { entries: Activity[] }) {
  const [kind, setKind] = useState<ActivityKind>("visits");
  const [currentMonth] = useState(() => monthIndex(new Date()));
  const [month, setMonth] = useState(currentMonth);

  const { byMonth, firstMonth, lastMonth } = useMemo(() => {
    const byMonth = new Map<number, Record<ActivityKind, Activity[]>>();
    let firstMonth = currentMonth;
    let lastMonth = currentMonth;

    for (const entry of entries) {
      const month = monthIndex(new Date(entry.timestamp));
      const group = byMonth.get(month) ?? { visits: [], clicks: [] };
      group[entry.contact ? "clicks" : "visits"].push(entry);
      byMonth.set(month, group);
      firstMonth = Math.min(month, firstMonth);
      lastMonth = Math.max(month, lastMonth);
    }

    return { byMonth, firstMonth, lastMonth };
  }, [entries, currentMonth]);

  const rows = byMonth.get(month)?.[kind] ?? [];
  const label = monthLabel.format(new Date(Date.UTC(Math.floor(month / 12), month % 12, 1)));
  const showClicks = kind === "clicks";

  return (
    <>
      <div className="activity-controls">
        <div className="activity-switch" role="group" aria-label="Вид статистики">
          <button type="button" aria-pressed={!showClicks} onClick={() => setKind("visits")}>
            Посещения
          </button>
          <button type="button" aria-pressed={showClicks} onClick={() => setKind("clicks")}>
            Клики
          </button>
        </div>
        <div className="activity-month" role="group" aria-label="Месяц">
          <button type="button" aria-label="Предыдущий месяц" disabled={month === firstMonth}
            onClick={() => setMonth(month - 1)}>
            ←
          </button>
          <span aria-live="polite">{label}</span>
          <button type="button" aria-label="Следующий месяц" disabled={month === lastMonth}
            onClick={() => setMonth(month + 1)}>
            →
          </button>
        </div>
      </div>
      <p className="activity-count" role="status">
        {showClicks ? "Кликов за месяц" : "Посещений за месяц"} <strong>{rows.length.toLocaleString("ru-RU")}</strong>
      </p>
      <div className="activity-table-scroll">
        <table className="activity-table" aria-label={showClicks ? "Клики" : "Посещения"}>
          <thead>
            <tr>
              <th scope="col">IP</th>
              <th scope="col">{showClicks ? "Дата клика" : "Дата посещения"}</th>
              {showClicks && <th scope="col">Кнопка</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((entry, index) => (
              <tr key={`${entry.timestamp}-${index}`}>
                <td>{entry.ip ?? "—"}</td>
                <td><time dateTime={entry.timestamp}>{visitDate.format(new Date(entry.timestamp))}</time></td>
                {entry.contact && <td>{contactLabels[entry.contact]}</td>}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td className="activity-empty" colSpan={showClicks ? 3 : 2}>За этот месяц записей нет.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function ActivityDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [entries, setEntries] = useState<Activity[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      passwordRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (entries) titleRef.current?.focus();
  }, [entries]);

  async function loadActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const password = new FormData(event.currentTarget).get("password");
    setPending(true);
    setError("");

    try {
      const response = await fetch("/api/activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });

      if (response.status === 401) {
        setError("Неверный пароль.");
        passwordRef.current?.select();
        return;
      }
      if (!response.ok) throw new Error("Activity request failed");

      setEntries(await response.json() as Activity[]);
    } catch {
      setError("Не удалось загрузить статистику. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog className={entries ? "activity-dialog" : "activity-dialog activity-dialog--locked"}
      ref={dialogRef} onClose={onClose} aria-labelledby="activity-title">
      <header className="activity-header">
        <h2 id="activity-title" ref={titleRef} tabIndex={-1}>Статистика сайта</h2>
        <button type="button" className="activity-close" aria-label="Закрыть"
          onClick={() => dialogRef.current?.close()}>
          ×
        </button>
      </header>
      {entries ? <ActivityTable entries={entries} /> : (
        <form className="activity-login" onSubmit={loadActivity}>
          <label htmlFor="activity-password">Пароль</label>
          <input ref={passwordRef} id="activity-password" name="password" type="password"
            autoComplete="current-password" required />
          {error && <p className="activity-error" role="alert">{error}</p>}
          <button className="activity-submit" type="submit" disabled={pending}>
            {pending ? "Загрузка…" : "Открыть статистику"}
          </button>
        </form>
      )}
    </dialog>
  );
}
