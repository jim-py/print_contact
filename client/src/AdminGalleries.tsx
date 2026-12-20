import { useCallback, useEffect, useState, type FormEvent } from "react";

type Gallery = {
  id: string; customer: string; order_number: string; token: string | null;
  count: number; folder: string; url: string; created_at: string;
};

const link = (token: string) => location.origin + "/upload#" + token;
const base = "/api/admin/galleries";

export default function AdminGalleries({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [rows, setRows] = useState<Gallery[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [copied, setCopied] = useState("");
  const request = useCallback(async (path = "", init?: RequestInit) => {
    const response = await fetch(base + path, init);
    if (response.status === 401) onUnauthorized();
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Не удалось обновить галереи.");
    return response;
  }, [onUnauthorized]);

  const reload = useCallback(async () => {
    setRows(await (await request()).json());
  }, [request]);
  useEffect(() => { void reload().catch(e => setError(e.message)); }, [reload]);

  async function change(action?: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action?.(); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Ошибка подключения"); }
    finally { setBusy(false); }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    void change(async () => {
      const result = await request("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      setSelected((await result.json()).token);
      form.reset();
    });
  }

  async function copy(token: string) {
    setSelected(token);
    setCopied("");
    try { await navigator.clipboard.writeText(link(token)); setCopied(token); }
    catch { setError("Выделите ссылку и скопируйте вручную."); }
  }

  return <section>
    <h2>Приём фотографий</h2>
    <form className="admin-form gallery-form" onSubmit={create}>
      <label>Имя покупателя<input name="customer" required maxLength={80} placeholder="Анна К." /></label>
      <label>Заказ Ozon · необязательно<input name="order" maxLength={80} /></label>
      <button disabled={busy}>Создать ссылку</button>
    </form>
    {selected && <div className="created-link">
      <input aria-label="Ссылка покупателя" readOnly value={link(selected)} onFocus={e => e.currentTarget.select()} />
      <button onClick={() => copy(selected)}>{copied === selected ? "Скопировано" : "Копировать"}</button>
    </div>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    <div className="gallery-row"><strong>Галереи · {rows.length}</strong>
      <button disabled={busy} onClick={() => change()}>Обновить</button>
    </div>
    {rows.map(g => <article className="gallery-row" key={g.id}>
      <div><strong>{g.customer}</strong> {g.order_number && "· Ozon " + g.order_number}
        <small>№ {g.id} · {new Date(g.created_at).toLocaleDateString("ru")} · {g.token ? g.count + " фото" : "Ссылка закрыта"}</small>
        <div className="folder-actions">
          <a href={g.url} title={g.folder} target="_blank" rel="noreferrer">Открыть папку ↗</a>
          {(!g.token || g.count > 0) && <a href={base + "/" + g.id + "/archive"} download>Скачать ZIP</a>}
        </div>
      </div>
      {g.token && <>
        <button disabled={busy} onClick={() => copy(g.token!)}>{copied === g.token ? "Скопировано" : "Копировать ссылку"}</button>
        <button disabled={busy} onClick={() => {
          if (confirm("Закрыть ссылку для «" + g.customer + "» навсегда? Покупатель потеряет доступ. Оригиналы останутся в Nextcloud.")) {
            void change(async () => {
              await request("/" + g.id, { method: "DELETE" });
              setSelected("");
            });
          }
        }}>Закрыть</button>
      </>}
    </article>)}
  </section>;
}
