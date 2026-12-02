import { useEffect, useState } from "react";

type Visit = {
  id: string;
  ip: string | null;
  timestamp: string;
  path: string | null;
};

type VisitsPage = {
  visits: Visit[];
  next: string | null;
  summary: { total: string; earliest: string | null; latest: string | null } | null;
};
type View = { status: "loading" | "denied" | "error" } | { status: "ready"; page: VisitsPage };
const timeZone = "Europe/Moscow";
const monthParts = new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", timeZone });
const monthLabel = new Intl.DateTimeFormat("ru-RU", { year: "numeric", month: "long", timeZone });
const visitDate = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "short", timeStyle: "medium", timeZone
});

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

export default function AdminPage({ accessKey }: { accessKey: string | null }) {
  const [today] = useState(currentMonth);
  const [month, setMonth] = useState(today);
  const [view, setView] = useState<View>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function open() {
      if (accessKey !== null) {
        const response = await fetch("/api/admin/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: accessKey }),
          signal
        });
        if (response.status === 401) {
          setView({ status: "denied" });
          return;
        }
        if (!response.ok) throw new Error("Admin sign-in failed");
      }

      const page = await loadVisits(today, undefined, signal);
      setView(page ? { status: "ready", page } : { status: "denied" });
    }

    void open().catch(() => {
      if (!signal.aborted) setView({ status: "error" });
    });
    return () => controller.abort();
  }, [accessKey, today]);

  async function changeMonth(offset: number) {
    if (busy) return;
    const date = new Date(`${month}-15T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + offset);
    const nextMonth = date.toISOString().slice(0, 7);
    setBusy(true);
    setError("");
    try {
      const page = await loadVisits(nextMonth);
      if (page) setMonth(nextMonth);
      setView(page ? { status: "ready", page } : { status: "denied" });
    } catch {
      setError("Не удалось открыть выбранный месяц. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (busy || view.status !== "ready" || !view.page.next) return;
    setBusy(true);
    setError("");
    try {
      const next = await loadVisits(month, view.page.next);
      setView(next
        ? { status: "ready", page: { ...view.page, visits: [...view.page.visits, ...next.visits], next: next.next } }
        : { status: "denied" });
    } catch {
      setError("Не удалось загрузить следующие посещения. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/session", { method: "DELETE" });
      if (!response.ok) throw new Error("Admin sign-out failed");
      setView({ status: "denied" });
    } catch {
      setError("Не удалось выйти. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page-shell">
      <section className="admin-panel" aria-labelledby="admin-title">
        <header className="admin-header">
          <h1 id="admin-title">Посещения сайта</h1>
          {view.status === "ready" && (
            <button type="button" disabled={busy} onClick={() => void signOut()}>Выйти</button>
          )}
        </header>
        {view.status === "loading" && <p role="status">Загрузка…</p>}
        {view.status === "denied" && <p>Откройте ссылку на админку с действующим ключом.</p>}
        {view.status === "error" && <p role="alert">Не удалось открыть статистику. Попробуйте ещё раз.</p>}
        {view.status === "ready" && (
          <>
            <div className="admin-month" role="group" aria-label="Месяц">
              <button type="button" aria-label="Предыдущий месяц" disabled={busy ||
                (month <= today && month <= (view.page.summary?.earliest ?? today))}
                onClick={() => void changeMonth(-1)}>←</button>
              <span aria-live="polite">{monthLabel.format(new Date(`${month}-15T12:00:00Z`))}</span>
              <button type="button" aria-label="Следующий месяц" disabled={busy ||
                (month >= today && month >= (view.page.summary?.latest ?? today))}
                onClick={() => void changeMonth(1)}>→</button>
            </div>
            <p className="admin-count">Посещений за месяц <strong>{Number(view.page.summary?.total ?? 0)
              .toLocaleString("ru-RU")}</strong></p>
            <div className="admin-table-scroll">
              <table className="admin-table" aria-label="Посещения">
                <thead>
                  <tr><th scope="col">IP</th><th scope="col">Дата посещения</th><th scope="col">Страница</th></tr>
                </thead>
                <tbody>
                  {view.page.visits.map((visit) => (
                    <tr key={visit.id}>
                      <td>{visit.ip ?? "—"}</td>
                      <td><time dateTime={visit.timestamp}>{visitDate.format(new Date(visit.timestamp))}</time></td>
                      <td>{visit.path ?? "—"}</td>
                    </tr>
                  ))}
                  {view.page.visits.length === 0 && <tr><td colSpan={3}>За этот месяц посещений нет.</td></tr>}
                </tbody>
              </table>
            </div>
            {error && <p className="admin-error" role="alert">{error}</p>}
            {view.page.next && (
              <button type="button" className="admin-more" disabled={busy} onClick={() => void loadMore()}>
                Показать ещё
              </button>
            )}
          </>
        )}
      </section>
    </main>
  );
}
