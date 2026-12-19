import { memo, useEffect, useRef, useState } from "react";
import { readGallery, thumbnail } from "./galleryRead";

type Photo = { id: string; name: string };
type Duplicate = { file: File; match: string };
type Failure = { file: File; message: string };

async function api(token: string, path = "", init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", "Bearer " + token);
  const url = "/api/photos" + path;
  const response = init?.method
    ? await fetch(url, { ...init, headers })
    : await readGallery(url, headers, init?.signal);
  if (response.status === 413) throw new Error("Файл слишком большой для сервера.");
  if (!response.ok && response.status !== 409) {
    throw new Error((await response.json().catch(() => null))?.error || "Нет ответа от сервера.");
  }
  return response;
}

const Picture = memo(function Picture({ token, photo, full = false }: { token: string; photo: Photo; full?: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let src = "";
    async function load() {
      try {
        const read = async () => (await api(token, "/" + photo.id + (full ? "?original=1" : ""), { signal })).blob();
        const blob = await (full ? read() : thumbnail(signal, read));
        if (!signal.aborted) {
          src = URL.createObjectURL(blob);
          setUrl(src);
        }
      } catch { if (!signal.aborted) setUrl("error"); }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { observer.disconnect(); void load(); }
    }, { rootMargin: "200px" });
    observer.observe(box.current!);
    return () => { observer.disconnect(); controller.abort(); URL.revokeObjectURL(src); };
  }, [token, photo.id, full]);
  return <span ref={box} className="picture">{url === "error" ? "Фото недоступно" :
    url ? <img src={url} alt={photo.name} /> : "…"}</span>;
});

export default function UploadPage({ token }: { token: string }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);
  const [failed, setFailed] = useState<Failure[]>([]);
  const [selected, setSelected] = useState<Photo>();
  const [notice, setNotice] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const reload = () => location.reload();
    window.addEventListener("hashchange", reload);
    const controller = new AbortController();
    api(token, "", { signal: controller.signal }).then(r => r.json()).then(rows => { setPhotos(rows); setReady(true); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => { controller.abort(); window.removeEventListener("hashchange", reload); };
  }, [token]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function send(files: File[], keep = false) {
    if (busy || !files.length) return;
    setBusy(true);
    setError("");
    setNotice("");
    setProgress({ done: 0, total: files.length });
    const repeats: Duplicate[] = [];
    const errors: Failure[] = [];
    let next = 0;
    async function worker() {
      while (next < files.length) {
        const file = files[next++];
        try {
          const response = await api(token, "/upload", {
            method: "POST", body: file, headers: {
              "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name),
              "X-Keep-Duplicate": keep ? "yes" : "no"
            }
          });
          const result = await response.json();
          if (response.status === 409) repeats.push({ file, match: result.duplicate });
          else setPhotos(current => [...current, result]);
        } catch (e) {
          errors.push({ file, message: e instanceof Error ? e.message : "Ошибка передачи" });
        } finally {
          setProgress(p => ({ ...p, done: p.done + 1 }));
        }
      }
    }
    await Promise.all([worker(), worker()]);
    setFailed(previous => [...previous, ...errors]);
    setDuplicates(repeats);
    setBusy(false);
    if (!errors.length && !repeats.length) setNotice("Фотографии сохранены. Можно вернуться в чат Ozon.");
  }

  async function remove(photo: Photo) {
    if (!confirm("Удалить «" + photo.name + "» из заказа?")) return;
    setBusy(true);
    setNotice("");
    setProgress({ done: 0, total: 0 });
    setError("");
    try {
      await api(token, "/" + photo.id, { method: "DELETE" });
      setPhotos(current => current.filter(p => p.id !== photo.id));
      dialog.current?.close();
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось удалить фото."); dialog.current?.close(); }
    finally { setBusy(false); }
  }

  return <main className="upload">
    <header><img src="/litera-monogram.webp" alt="" />Литера</header>
    <h1>Фотографии для печати</h1>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {!ready && !error && <p>Открываем галерею…</p>}
    {ready && <>
      <section className="upload-box">
        <p>Выберите фото с устройства. Оригиналы сохранятся без сжатия.</p>
        <input ref={picker} hidden multiple type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void send(files);
        }} />
        <button className="primary" disabled={busy || !!duplicates.length} onClick={() => picker.current?.click()}>＋ Добавить фотографии</button>
        <small>JPEG, PNG, WebP · до 100 МБ на файл</small>
        {busy && progress.total > 0 && <div role="status">
          <progress value={progress.done} max={progress.total} />
          Проверено {progress.done} из {progress.total}. Не закрывайте страницу.
        </div>}
      </section>
      {!!duplicates.length && <section className="photo-question">
        <h2>Повторы · {duplicates.length}</h2>
        <p>Эти фото уже есть в галерее. Сохранить ещё по одной копии?</p>
        <ul>{duplicates.map(({ file, match }, i) => <li key={i}>{file.name} — совпадает с {match}</li>)}</ul>
        <button className="primary" onClick={() => { setDuplicates([]); setNotice("Повторы пропущены."); }}>Нет, пропустить</button>{" "}
        <button onClick={() => { setDuplicates([]); void send(duplicates.map(d => d.file), true); }}>Да, оставить</button>
      </section>}
      {!!failed.length && <section className="photo-question" role="alert">
        <h2>Проверьте загрузку · {failed.length}</h2>
        <ul>{failed.map(({ file, message }, i) => <li key={i}>{file.name} — {message}</li>)}</ul>
        <button disabled={busy || !!duplicates.length} onClick={() => { setFailed([]); void send(failed.map(f => f.file)); }}>Повторить</button>
      </section>}
      <h2 aria-live="polite">Сохранено фото · {photos.length}</h2>
      {!failed.length && notice && <p className="photo-success">{notice}</p>}
      <div className="photo-grid">{photos.map(photo =>
        <button key={photo.id} aria-label={"Открыть " + photo.name} onClick={() => { setSelected(photo); dialog.current?.showModal(); }}>
          <Picture photo={photo} token={token} />
        </button>)}</div>
      <dialog ref={dialog} onClose={() => setSelected(undefined)}>
        {selected && <>
          <div className="gallery-row"><strong>{selected.name}</strong><button onClick={() => dialog.current?.close()}>Закрыть</button></div>
          <Picture key={selected.id} token={token} photo={selected} full />
          <button disabled={busy || !!duplicates.length} onClick={() => remove(selected)}>Удалить фото</button>
        </>}
      </dialog>
    </>}
  </main>;
}
