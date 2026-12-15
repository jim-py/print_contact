import { useEffect, useRef, useState } from "react";

type Example = { file: string; caption: string };

function paper(name: string, finish: string): Example[] {
  return [
    { file: name + ".webp", caption: finish + " · 10 × 15 см" },
    { file: name + "-close.webp", caption: finish + " · крупный план" }
  ];
}

const satin = paper("satin", "Сатин");
const finishes = [...paper("matte", "Матовая бумага"), ...paper("gloss", "Глянец"), ...satin];
const tracker = [
  { file: "tracker-1.webp", caption: "Наклейки для трекера" },
  { file: "tracker-2.webp", caption: "Наклейки для трекера" },
  { file: "tracker-3.webp", caption: "Наклейки для трекера" },
  { file: "tracker-pack.webp", caption: "Упаковка наклеек" }
];

export const examples = {
  a6: [...finishes, ...paper("supergloss", "Суперглянец")],
  a4: finishes,
  photobook: satin,
  tracker,
  stickers: [
    { file: "stickers-1.webp", caption: "Стикеры" },
    { file: "stickers-2.webp", caption: "Стикеры" },
    { file: "vibe-1.webp", caption: "Вайбовые стикеры" },
    { file: "vibe-2.webp", caption: "Вайбовые стикеры" },
    { file: "plotter.mp4", caption: "Работа плоттера" },
    ...tracker
  ],
  cards: [
    { file: "cards-litera-1.webp", caption: "Визитки «Литера»" },
    { file: "cards-litera-video.mp4", caption: "Визитки «Литера»" },
    { file: "cards-litera-2.webp", caption: "Визитки «Литера»" },
    { file: "cards-litera-3.webp", caption: "Визитки «Литера»" },
    { file: "cards-anna-1.webp", caption: "Визитки «Анастасия»" },
    { file: "cards-anna-video.mp4", caption: "Визитки «Анастасия»" },
    { file: "cards-anna-2.webp", caption: "Визитки «Анастасия»" },
    { file: "cards-anna-3.webp", caption: "Визитки «Анастасия»" },
    { file: "cards-anna-pack.webp", caption: "Упаковка визиток" }
  ]
};

function ExampleVideo({ item, active }: { item: Example; active: boolean }) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    if (!active) {
      player.pause();
      return;
    }
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      player.muted = true;
      void player.play().catch(() => {
        // A tap can start playback if the browser blocks autoplay.
      });
    }
    return () => player.pause();
  }, [active]);

  function togglePlayback() {
    const player = video.current;
    if (!player) return;
    if (player.paused) void player.play().catch(() => undefined);
    else player.pause();
  }

  return (
    <video ref={video} playsInline muted loop preload="metadata"
      role="button" tabIndex={0} aria-label={`${item.caption} — воспроизвести или приостановить`}
      src={`/examples/${item.file}`} onClick={togglePlayback}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        togglePlayback();
      }} />
  );
}

export function Examples({ title, items }: { title: string; items: Example[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState<number | null>(null);

  function showSlide(position: number) {
    const element = track.current;
    if (!element) return;
    const next = (position + items.length) % items.length;
    element.scrollTo({ left: next * element.clientWidth });
  }

  return (
    <>
      <button className="examples-open" type="button" aria-haspopup="dialog"
        onClick={() => {
          setIndex(0);
          dialog.current?.showModal();
        }}>
        Посмотреть примеры <span aria-hidden="true">↗</span>
      </button>
      <dialog className="examples" ref={dialog} aria-label={title} onClose={() => setIndex(null)}
        onKeyDown={(event) => {
          if (index === null) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          showSlide(index + (event.key === "ArrowLeft" ? -1 : 1));
        }}>
        <header>
          <strong>{title}</strong>
          {index !== null && <small>{index + 1} / {items.length}</small>}
          <button type="button" aria-label="Закрыть" onClick={() => dialog.current?.close()}>×</button>
        </header>
        {index !== null && (
          <>
            <div className="example-stage" ref={track} role="group" aria-label="Примеры работ"
              onScroll={({ currentTarget }) => {
                const { scrollLeft, clientWidth } = currentTarget;
                if (!clientWidth) return;
                const nearest = Math.round(scrollLeft / clientWidth);
                setIndex(Math.max(0, Math.min(nearest, items.length - 1)));
              }}>
              {items.map((item, position) => (
                <div className="example-slide" key={item.file} inert={position !== index}>
                  {Math.abs(position - index) <= 1 && (item.file.endsWith(".mp4")
                    ? <ExampleVideo item={item} active={position === index} />
                    : <img src={`/examples/${item.file}`} alt={item.caption} draggable={false} />)}
                </div>
              ))}
            </div>
            <footer>
              <button type="button" aria-label="Предыдущий пример" onClick={() => showSlide(index - 1)}>‹</button>
              <div className="example-details">
                <div aria-live="polite" aria-atomic="true">
                  <span key={index}>{items[index].caption}</span>
                </div>
                <div className="example-dots" role="group" aria-label="Выбор примера">
                  {items.map((item, position) => (
                    <button type="button" key={item.file} aria-current={position === index}
                      aria-label={`${position + 1}. ${item.caption}${item.file.endsWith(".mp4") ? ", видео" : ""}`}
                      onClick={() => showSlide(position)} />
                  ))}
                </div>
              </div>
              <button type="button" aria-label="Следующий пример" onClick={() => showSlide(index + 1)}>›</button>
            </footer>
          </>
        )}
      </dialog>
    </>
  );
}
