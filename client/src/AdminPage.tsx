import { useEffect, useState, type FormEvent } from "react";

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
type AuthMode = "setup" | "login";
type View = { status: "loading" | "denied" | "error" | AuthMode } | { status: "ready"; page: VisitsPage };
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
  const [createdUsername, setCreatedUsername] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function open() {
      if (accessKey !== null) {
        const response = await fetch("/api/admin/access", {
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

      const response = await fetch("/api/admin/access", { signal });
      if (response.status === 401) {
        setView({ status: "denied" });
        return;
      }
      if (!response.ok) throw new Error("Admin access check failed");
      const { mode } = await response.json() as { mode: AuthMode | "authenticated" };
      if (mode === "authenticated") {
        const page = await loadVisits(today, undefined, signal);
        setView(page ? { status: "ready", page } : { status: "denied" });
      } else {
        setView({ status: mode });
      }
    }

    void open().catch(() => {
      if (!signal.aborted) setView({ status: "error" });
    });
    return () => controller.abort();
  }, [accessKey, today]);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (view.status !== "setup" && view.status !== "login")) return;
    const setup = view.status === "setup";
    const fields = new FormData(event.currentTarget);
    const username = String(fields.get("username") ?? "");
    const password = String(fields.get("password") ?? "");
    setError("");
    if (setup && password !== fields.get("confirmation")) {
      setError("Пароли не совпадают.");
      return;
    }

    setBusy(true);
    let signedIn = false;
    try {
      const response = await fetch(setup ? "/api/admin/account" : "/api/admin/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      if (response.status === 403) {
        setView({ status: "denied" });
        return;
      }
      if (setup && response.status === 409) {
        setView({ status: "login" });
        return;
      }
      if (response.status === 400 || response.status === 401) {
        setError(setup ? "Проверьте логин и длину пароля." : "Неверный логин или пароль.");
        return;
      }
      if (!response.ok) throw new Error("Admin authentication failed");

      if (setup) {
        setCreatedUsername(username.trim());
        setView({ status: "login" });
      } else {
        signedIn = true;
        const page = await loadVisits(today);
        setMonth(today);
        setView(page ? { status: "ready", page } : { status: "denied" });
      }
    } catch {
      if (signedIn) {
        setView({ status: "error" });
      } else {
        setError(setup
          ? "Не удалось создать администратора. Попробуйте ещё раз."
          : "Не удалось войти. Попробуйте ещё раз.");
      }
    } finally {
      setBusy(false);
    }
  }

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

  const setup = view.status === "setup";
  const title = view.status === "ready" ? "Посещения сайта"
    : setup ? "Создание администратора" : "Вход в админку";

  return (
    <main className="page-shell">
      <section className="admin-panel" aria-labelledby="admin-title">
        <header className="admin-header">
          <h1 id="admin-title">{title}</h1>
          {view.status === "ready" && (
            <button type="button" disabled={busy} onClick={() => void signOut()}>Выйти</button>
          )}
        </header>
        {view.status === "loading" && <p role="status">Загрузка…</p>}
        {view.status === "denied" && <p>Откройте ссылку на админку с действующим ключом.</p>}
        {view.status === "error" && <p role="alert">Не удалось открыть статистику. Попробуйте ещё раз.</p>}
        {(setup || view.status === "login") && (
          <form className="admin-form" key={view.status} onSubmit={(event) => void submitCredentials(event)}>
            {!setup && createdUsername && <p role="status">Администратор создан. Войдите с новым паролем.</p>}
            <label>
              Логин
              <input name="username" autoComplete="username" defaultValue={createdUsername} maxLength={64} required />
            </label>
            <label>
              Пароль
              <input name="password" type="password" autoComplete={setup ? "new-password" : "current-password"}
                minLength={setup ? 12 : undefined} maxLength={128} required />
            </label>
            {setup && (
              <>
                <p className="admin-password-hint">Минимум 12 символов.</p>
                <label>
                  Повторите пароль
                  <input name="confirmation" type="password" autoComplete="new-password" maxLength={128} required />
                </label>
              </>
            )}
            {error && <p className="admin-error" role="alert">{error}</p>}
            <button type="submit" disabled={busy}>
              {busy ? "Подождите…" : setup ? "Создать администратора" : "Войти"}
            </button>
          </form>
        )}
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
