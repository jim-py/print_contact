import { useRef, useState } from "react";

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

export function Examples({ title, items }: { title: string; items: Example[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const current = index === null ? null : items[index];

  function move(step: number) {
    setIndex((previous) => previous === null ? null : (previous + step + items.length) % items.length);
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
          if (event.target instanceof HTMLVideoElement) return;
          if (event.key === "ArrowLeft") move(-1);
          if (event.key === "ArrowRight") move(1);
        }}>
        <header>
          <strong>{title}</strong>
          <button type="button" aria-label="Закрыть" onClick={() => dialog.current?.close()}>×</button>
        </header>
        <div className="example-stage"
          onTouchStart={({ touches }) => {
            swipe.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
          }}
          onTouchEnd={({ changedTouches }) => {
            if (!swipe.current) return;
            const dx = changedTouches[0].clientX - swipe.current.x;
            const dy = changedTouches[0].clientY - swipe.current.y;
            swipe.current = null;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
          }}>
          {current && (current.file.endsWith(".mp4")
            ? <video key={current.file} controls playsInline preload="metadata" aria-label={current.caption}
                onTouchStart={(event) => event.stopPropagation()} src={`/examples/${current.file}`} />
            : <img src={`/examples/${current.file}`} alt={current.caption} />)}
        </div>
        <footer>
          <button type="button" aria-label="Предыдущий пример" onClick={() => move(-1)}>‹</button>
          <div aria-live="polite">
            {current && index !== null && <>{current.caption}<small>{index + 1} / {items.length}</small></>}
          </div>
          <button type="button" aria-label="Следующий пример" onClick={() => move(1)}>›</button>
        </footer>
      </dialog>
    </>
  );
}
