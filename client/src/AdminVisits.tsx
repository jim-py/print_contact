import { useEffect, useState } from "react";
import { contactLabels, type ContactType } from "./config";
import products from "./products.json";

type Visit = {
  id: string;
  ip: string | null;
  timestamp: string;
  path: string | null;
  promo: string | null;
  clicks: Partial<Record<ContactType, number>>;
  ozon?: Record<string, number>;
};

type VisitsPage = {
  productNames: Record<string, string>;
  visits: Visit[];
  next: string | null;
  summary: { total: string; earliest: string | null; latest: string | null } | null;
};

const timeZone = "Europe/Moscow";
const monthParts = new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", timeZone });
const monthLabel = new Intl.DateTimeFormat("ru-RU", { year: "numeric", month: "long", timeZone });
const visitDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "medium", timeZone });
const contacts = Object.keys(contactLabels) as ContactType[];
const productNames = new Map(products.map(({ sku, title }) => [String(sku), title]));

function visitClicks(visit: Visit, names: Record<string, string>) {
  const labels: string[] = [];
  function add(label: string, count: number) {
    labels.push(count > 1 ? `${label} ×${count}` : label);
  }
  for (const contact of contacts) {
    const count = visit.clicks[contact];
    if (!count) continue;
    if (contact !== "ozon" || !visit.ozon) {
      add(contactLabels[contact], count);
      continue;
    }
    for (const [target, clicks] of Object.entries(visit.ozon)) {
      if (target === "shop") add("Магазин Ozon", clicks);
      else if (target === "unknown") add("Ozon (без уточнения)", clicks);
      else add(`Ozon · ${names?.[target] ?? productNames.get(target) ?? `Артикул ${target}`}`, clicks);
    }
  }
  return labels;
}

function currentMonth() {
  const parts = monthParts.formatToParts(new Date());
  return `${parts.find(({ type }) => type === "year")?.value}-${parts.find(({ type }) => type === "month")?.value}`;
}

async function loadVisits(month: string, before?: string, signal?: AbortSignal): Promise<VisitsPage | null> {
  const search = new URLSearchParams({ month });
  if (before) search.set("before", before);
  const response = await fetch(`/api/admin/visits?${search}`, { signal });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Visits request failed");
  return await response.json() as VisitsPage;
}

export default function AdminVisits({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [today] = useState(currentMonth);
  const [month, setMonth] = useState(today);
  const [page, setPage] = useState<VisitsPage | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void loadVisits(today, undefined, controller.signal).then((result) => {
      if (result) setPage(result);
      else onUnauthorized();
    }).catch(() => {
      if (!controller.signal.aborted) setError("Не удалось загрузить посещения.");
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [onUnauthorized, today]);

  async function changeMonth(offset: number) {
    if (busy) return;
    const date = new Date(`${month}-15T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + offset);
    const nextMonth = date.toISOString().slice(0, 7);
    setBusy(true);
    setError("");
    try {
      const result = await loadVisits(nextMonth);
      if (result) {
        setMonth(nextMonth);
        setPage(result);
      } else {
        onUnauthorized();
      }
    } catch {
      setError("Не удалось открыть выбранный месяц. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (busy || !page?.next) return;
    setBusy(true);
    setError("");
    try {
      const next = await loadVisits(month, page.next);
      if (next) setPage({ ...page, productNames: {...page.productNames, ...next.productNames},
        visits: [...page.visits, ...next.visits], next: next.next });
      else onUnauthorized();
    } catch {
      setError("Не удалось загрузить следующие посещения. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="admin-visits-title">
      <h2 id="admin-visits-title">Посещения сайта</h2>
      {busy && !page && <p role="status">Загрузка…</p>}
      {page && (
        <>
          <div className="admin-month" role="group" aria-label="Месяц">
            <button type="button" aria-label="Предыдущий месяц" disabled={busy ||
              (month <= today && month <= (page.summary?.earliest ?? today))}
              onClick={() => void changeMonth(-1)}>←</button>
            <span aria-live="polite">{monthLabel.format(new Date(`${month}-15T12:00:00Z`))}</span>
            <button type="button" aria-label="Следующий месяц" disabled={busy ||
              (month >= today && month >= (page.summary?.latest ?? today))}
              onClick={() => void changeMonth(1)}>→</button>
          </div>
          <p className="admin-count">Посещений за месяц <strong>{Number(page.summary?.total ?? 0)
            .toLocaleString("ru-RU")}</strong></p>
          <div className="admin-table-scroll">
            <table className="admin-table" aria-label="Посещения">
              <thead>
                <tr>
                  <th scope="col">IP</th>
                  <th scope="col">Дата посещения</th>
                  <th scope="col">Страница</th>
                  <th scope="col">Промокод</th>
                  <th scope="col">Клики по контактам и товарам</th>
                </tr>
              </thead>
              <tbody>
                {page.visits.map((visit) => {
                  const clicks = visitClicks(visit, page.productNames);
                  return (
                    <tr key={visit.id}>
                      <td>{visit.ip ?? "—"}</td>
                      <td><time dateTime={visit.timestamp}>{visitDate.format(new Date(visit.timestamp))}</time></td>
                      <td>{visit.path ?? "—"}</td>
                      <td>{visit.promo ? <code>{visit.promo}</code> : "—"}</td>
                      <td>{clicks.length ? clicks.map((label) => <div key={label}>{label}</div>) : "—"}</td>
                    </tr>
                  );
                })}
                {page.visits.length === 0 && <tr><td colSpan={5}>За этот месяц посещений нет.</td></tr>}
              </tbody>
            </table>
          </div>
          {page.next && (
            <button type="button" className="admin-more" disabled={busy} onClick={() => void loadMore()}>
              Показать ещё
            </button>
          )}
        </>
      )}
      {error && <p className="admin-error" role="alert">{error}</p>}
    </section>
  );
}
