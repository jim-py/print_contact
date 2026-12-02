import { useCallback, useEffect, useState, type FormEvent } from "react";
import AdminQrCodes from "./AdminQrCodes";
import AdminVisits from "./AdminVisits";

type AuthMode = "setup" | "login";
type AdminStatus = "loading" | "denied" | "error" | "ready" | AuthMode;

export default function AdminPage({ accessKey }: { accessKey: string | null }) {
  const [status, setStatus] = useState<AdminStatus>("loading");
  const [section, setSection] = useState<"visits" | "qr">("visits");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [createdUsername, setCreatedUsername] = useState("");
  const onUnauthorized = useCallback(() => setStatus("denied"), []);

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
          setStatus("denied");
          return;
        }
        if (!response.ok) throw new Error("Admin sign-in failed");
      }

      const response = await fetch("/api/admin/access", { signal });
      if (response.status === 401) {
        setStatus("denied");
        return;
      }
      if (!response.ok) throw new Error("Admin access check failed");
      const { mode } = await response.json() as { mode: AuthMode | "authenticated" };
      setStatus(mode === "authenticated" ? "ready" : mode);
    }

    void open().catch(() => {
      if (!signal.aborted) setStatus("error");
    });
    return () => controller.abort();
  }, [accessKey]);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (status !== "setup" && status !== "login")) return;
    const setup = status === "setup";
    const fields = new FormData(event.currentTarget);
    const username = String(fields.get("username") ?? "");
    const password = String(fields.get("password") ?? "");
    setError("");
    if (setup && password !== fields.get("confirmation")) {
      setError("Пароли не совпадают.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(setup ? "/api/admin/account" : "/api/admin/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      if (response.status === 403) {
        setStatus("denied");
        return;
      }
      if (setup && response.status === 409) {
        setStatus("login");
        return;
      }
      if (response.status === 400 || response.status === 401) {
        setError(setup ? "Проверьте логин и длину пароля." : "Неверный логин или пароль.");
        return;
      }
      if (!response.ok) throw new Error("Admin authentication failed");

      if (setup) {
        setCreatedUsername(username.trim());
        setStatus("login");
      } else {
        setStatus("ready");
      }
    } catch {
      setError(setup
        ? "Не удалось создать администратора. Попробуйте ещё раз."
        : "Не удалось войти. Попробуйте ещё раз.");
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
      setStatus("denied");
    } catch {
      setError("Не удалось выйти. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  const setup = status === "setup";
  const title = status === "ready" ? "Админка"
    : setup ? "Создание администратора" : "Вход в админку";

  return (
    <main className="page-shell">
      <section className="admin-panel" aria-labelledby="admin-title">
        <header className="admin-header">
          <h1 id="admin-title">{title}</h1>
          {status === "ready" && (
            <button type="button" disabled={busy} onClick={() => void signOut()}>Выйти</button>
          )}
        </header>
        {status === "loading" && <p role="status">Загрузка…</p>}
        {status === "denied" && <p>Откройте ссылку на админку с действующим ключом.</p>}
        {status === "error" && <p role="alert">Не удалось открыть админку. Попробуйте ещё раз.</p>}
        {(setup || status === "login") && (
          <form className="admin-form" key={status} onSubmit={(event) => void submitCredentials(event)}>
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
        {status === "ready" && (
          <>
            <nav className="admin-nav" aria-label="Разделы админки">
              <button type="button" aria-pressed={section === "visits"} onClick={() => setSection("visits")}>
                Посещения
              </button>
              <button type="button" aria-pressed={section === "qr"} onClick={() => setSection("qr")}>
                QR-коды
              </button>
            </nav>
            {error && <p className="admin-error" role="alert">{error}</p>}
            {section === "visits"
              ? <AdminVisits onUnauthorized={onUnauthorized} />
              : <AdminQrCodes onUnauthorized={onUnauthorized} />}
          </>
        )}
      </section>
    </main>
  );
}
