import { useEffect, useState } from "react";

type Promo = { code: string; url: string; createdAt: string };
const creationDate = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow"
});

export default function AdminQrCodes({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [promos, setPromos] = useState<Promo[]>([]);
  const [selectedCode, setSelectedCode] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const selected = promos.find(({ code }) => code === selectedCode);

  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      const response = await fetch("/api/admin/promos", { signal: controller.signal });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) throw new Error("Promos request failed");
      const entries = await response.json() as Promo[];
      setPromos(entries);
      setSelectedCode(entries[0]?.code ?? "");
    }
    void open().catch(() => {
      if (!controller.signal.aborted) setError("Не удалось загрузить QR-коды.");
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [onUnauthorized]);

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/promos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) throw new Error("Promo generation failed");
      const promo = await response.json() as Promo;
      setPromos((previous) => [promo, ...previous]);
      setSelectedCode(promo.code);
    } catch {
      setError("Не удалось создать QR-код. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  const image = selected && `/api/admin/promos/${encodeURIComponent(selected.code)}/qr`;

  return (
    <section className="admin-qr" aria-labelledby="admin-qr-title">
      <div className="admin-qr-header">
        <h2 id="admin-qr-title">QR-коды</h2>
        <button type="button" disabled={busy} onClick={() => void generate()}>Создать QR-код</button>
      </div>
      {promos.length > 0 && (
        <label className="admin-qr-select">
          Сохранённые QR-коды
          <select value={selectedCode} onChange={(event) => setSelectedCode(event.target.value)}>
            {promos.map((promo) => (
              <option key={promo.code} value={promo.code}>
                {promo.code} · {creationDate.format(new Date(promo.createdAt))}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && image && (
        <div className="admin-qr-preview">
          <img src={image} alt={`QR-код для промокода ${selected.code}`} width={208} height={208} />
          <div className="admin-qr-details">
            <a href={selected.url} target="_blank" rel="noreferrer">{selected.url}</a>
            <a className="admin-qr-download" href={image} download={`promo-${selected.code}.png`}>Скачать PNG</a>
          </div>
        </div>
      )}
      {error && <p className="admin-error" role="alert">{error}</p>}
    </section>
  );
}
