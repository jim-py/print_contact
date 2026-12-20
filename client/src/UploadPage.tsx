import { memo, useEffect, useMemo, useRef, useState } from "react";
import { readGallery, thumbnail } from "./galleryRead";

import PhotoViewer from "./PhotoViewer";
import { transfer, bytes, remaining, type Photo } from "./transfer";
const collator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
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
  const [sort, setSort] = useState("old");
  const [size, setSize] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [stats, setStats] = useState("");
  const [fraction, setFraction] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const ordered = useMemo(() => [...photos].sort((a, b) => {
    if (sort === "name") return collator.compare(a.name, b.name);
    const order = a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
    return sort === "new" ? -order : order;
  }), [sort, photos]);
  const total = photos.every(p => p.bytes != null) ? bytes(photos.reduce((n, p) => n + (p.bytes ?? 0), 0)) : "";
  const locked = busy || !!duplicates.length;
  const index = ordered.findIndex(p => p.id === selected?.id);
  function toggle(photo: Photo) {
    if (!chosen) return setSelected(photo);
    const next = new Set(chosen);
    if (!next.delete(photo.id)) next.add(photo.id);
    setChosen(next);
  }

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
    if (busy || !files.length || !ready || chosen) return;
    setBusy(true);
    setError("");
    setNotice("");
    setProgress({ done: 0, total: files.length });
    const repeats: Duplicate[] = [];
    const errors: Failure[] = [];
    let next = 0;
    setStats("");
    const started = performance.now();
    const volume = files.reduce((n, file) => n + file.size, 0);
    let transmitted = 0, skipped = 0;
    setFraction(0);
    const timer = setInterval(() => {
      const rate = transmitted * 1000 / (performance.now() - started);
      const left = volume - transmitted - skipped;
      setFraction(volume ? (transmitted + skipped) / volume : 0);
      setStats(left <= 0 ? "Сохраняем…" : rate ? bytes(rate) + "/с · осталось ≈ " + remaining(left / rate) : "");
    }, 250);
    async function worker() {
      while (next < files.length) {
        const file = files[next++];
        let loaded = 0;
        try {
          const result = await transfer(token, file, keep, n => { transmitted += n - loaded; loaded = n; });
          transmitted += file.size - loaded;
          if ("duplicate" in result) repeats.push({ file, match: result.duplicate });
          else setPhotos(current => [...current, result]);
        } catch (e) {
          skipped += file.size - loaded;
          errors.push({ file, message: e instanceof Error ? e.message : "Ошибка передачи" });
        } finally {
          setProgress(p => ({ ...p, done: p.done + 1 }));
        }
      }
    }
    await Promise.all([worker(), worker()]);
    clearInterval(timer);
    setFailed(previous => [...previous, ...errors]);
    setDuplicates(repeats);
    setBusy(false);
    if (!errors.length && !repeats.length) setNotice("Фотографии сохранены");
  }

  async function remove(items: Photo[]) {
    if (locked || !items.length || !confirm(items.length === 1 ? "Удалить «" + items[0].name + "»?" : "Удалить выбранные фото (" + items.length + ")?")) return;
    setSelected(undefined);
    setBusy(true);
    setDeleting(true);
    setNotice("");
    setStats("");
    setError("");
    setProgress({ done: 0, total: items.length });
    const removed = new Set<string>();
    try {
      for (const item of items) {
        await api(token, "/" + item.id, { method: "DELETE" });
        removed.add(item.id);
        setProgress({ done: removed.size, total: items.length });
      }
      setChosen(null);
    } catch {
      setError("Удалено " + removed.size + " из " + items.length + ". Попробуйте ещё раз.");
      if (chosen) setChosen(new Set([...chosen].filter(id => !removed.has(id))));
    } finally {
      setPhotos(current => current.filter(p => !removed.has(p.id)));
      setBusy(false);
      setDeleting(false);
    }
  }

  return <main className="upload" onDragOver={e => {
    e.preventDefault();
    if (ready && !locked && !chosen) setDragging(true);
  }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={e => {
      e.preventDefault();
      setDragging(false);
      if (!locked) void send(Array.from(e.dataTransfer.files));
    }}>
    <header><img src="/litera-monogram.webp" alt="" />Литера</header>
    <h1>Фотографии для печати</h1>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {!ready && !error && <p>Открываем галерею…</p>}
    {ready && <>
      {dragging && <div className="drop-layer">Отпустите фотографии</div>}
      <section className="upload-box">
        <input ref={picker} hidden multiple type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/tiff,image/gif,.heic,.heif,.jpg,.jpeg,.tiff,.tif" onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void send(files);
        }} />
        {busy ? <div role="status">
          <strong>{deleting ? "Удаление" : "Загрузка"} · {progress.done} из {progress.total}</strong>
          <progress value={deleting ? progress.done / progress.total : fraction} max={1} />
          <small>{stats}</small>
        </div> : <>
          <button className="primary" disabled={locked || !!chosen} onClick={() => picker.current?.click()}>＋ Добавить фото</button>
          <small><span className="drop-hint">Или перетащите сюда · </span>до 100 МБ на файл</small>
        </>}
        {!failed.length && notice && <div role="status" className="photo-success">{notice}</div>}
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
        <button disabled={locked || !!chosen} onClick={() => { setFailed([]); void send(failed.map(f => f.file)); }}>Повторить</button>
      </section>}
      <div className="photo-tools">
        <h2 aria-live="polite">{chosen ? "Выбрано " + chosen.size : photos.length + " фото"}{!chosen && total && <small> · {total}</small>}</h2>
        {!!photos.length && (chosen ? <>
          <button disabled={busy} onClick={() => setChosen(new Set(chosen.size === photos.length ? [] : photos.map(p => p.id)))}>
            {chosen.size === photos.length ? "Снять все" : "Выбрать все"}</button>
          <button className="primary" disabled={!chosen.size || locked} onClick={() => remove(ordered.filter(p => chosen.has(p.id)))}>Удалить</button>
          <button disabled={busy} onClick={() => setChosen(null)}>Отмена</button>
        </> : <>
          <select aria-label="Сортировка" value={sort} onChange={e => setSort(e.target.value)}>
            <option value="old">Сначала ранние</option><option value="new">Сначала новые</option><option value="name">По имени</option>
          </select>
          <button aria-label="Размер миниатюр" title="Размер миниатюр" onClick={() => setSize((size + 1) % 3)}>
            <span className="size-icon" style={{ gridTemplateColumns: "repeat(" + (4-size) + ",1fr)" }}>
              {Array.from({ length: (4-size)**2 }, (_, i) => <i key={i}/>)}
            </span>
          </button>
          <button disabled={locked} onClick={() => setChosen(new Set())}>Выбрать</button>
        </>)}
      </div>
      <div className={"photo-grid size-" + size}>{ordered.map(photo =>
        <div className={"photo-tile" + (chosen?.has(photo.id) ? " marked" : "")} key={photo.id}>
          <button className="tile-image" disabled={deleting} aria-pressed={chosen?.has(photo.id)}
            aria-label={(chosen ? "Выбрать " : "Открыть ") + photo.name} title={photo.name} onClick={() => toggle(photo)}>
            <Picture photo={photo} token={token} />
            {chosen && <span className="tile-check">{chosen.has(photo.id) && "✓"}</span>}
          </button>
          {!chosen && <button className="tile-delete" disabled={locked} aria-label={"Удалить " + photo.name} onClick={() => remove([photo])}>×</button>}
        </div>)}</div>
      {selected && index >= 0 && <PhotoViewer id={selected.id} count={ordered.length} index={index} disabled={locked}
        move={step => { if (ordered[index + step]) setSelected(ordered[index + step]); }}
        close={() => setSelected(undefined)} remove={() => remove([selected])}>
        <Picture key={selected.id} token={token} photo={selected} full />
      </PhotoViewer>}
    </>}
  </main>;
}
