import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

type Point = { x: number; y: number };
const origin = { x: 0, y: 0 };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (n: number, bound: number) => Math.max(-bound, Math.min(bound, n));

function Zoom({ children, move }: { children: ReactNode; move: (step: number) => void }) {
  const pointers = useRef(new Map<number, Point>());
  const start = useRef<Point | null>(null);
  const [pose, setPose] = useState({ ...origin, scale: 1 });
  const point = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });
  function down(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, point(e));
    start.current = pointers.current.size === 1 && pose.scale === 1 ? point(e) : null;
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const points = pointers.current;
    const previous = points.get(e.pointerId);
    if (!previous) return;
    const current = point(e);
    points.set(e.pointerId, current);
    const other = [...points].find(([id]) => id !== e.pointerId)?.[1];
    const rect = e.currentTarget.getBoundingClientRect();
    setPose(old => {
      const ratio = other ? distance(current, other) / Math.max(1, distance(previous, other)) : 1;
      const scale = Math.min(5, Math.max(1, old.scale * ratio));
      function offset(value: number, delta: number, size: number, anchor: number) {
        const shift = other ? (value - anchor) * (scale / old.scale - 1) : delta;
        return clamp(value + shift, size * (scale - 1) / 2);
      }
      return { scale,
        x: offset(old.x, current.x - previous.x, rect.width, (other?.x ?? 0) - rect.left - rect.width / 2),
        y: offset(old.y, current.y - previous.y, rect.height, (other?.y ?? 0) - rect.top - rect.height / 2) };
    });
  }
  function up(e: PointerEvent) {
    pointers.current.delete(e.pointerId);
    const from = start.current;
    start.current = null;
    if (!from || e.type !== "pointerup") return;
    const dx = e.clientX - from.x;
    if (Math.abs(dx) > Math.max(48, Math.abs(e.clientY - from.y) * 1.4)) move(dx > 0 ? -1 : 1);
  }
  return <div className="zoom-stage" onPointerDown={down} onPointerMove={drag}
    onPointerUp={up} onPointerCancel={up} onDoubleClick={() => setPose({ ...origin, scale: pose.scale === 1 ? 2 : 1 })}>
    <div style={{ transform: "translate(" + pose.x + "px," + pose.y + "px) scale(" + pose.scale + ")" }}>{children}</div>
  </div>;
}

export default function PhotoViewer({ children, id, index, count, close, move, remove, disabled }: {
  children: ReactNode; id: string; index: number; count: number; close: () => void;
  move: (step: number) => void; remove: () => void; disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    el.showModal();
    return () => { el.close(); document.body.style.overflow = before; };
  }, []);
  return <dialog className="photo-viewer" ref={dialog} onCancel={close} aria-label="Просмотр фото" onKeyDown={e => {
    if (e.key === "ArrowLeft") move(-1);
    if (e.key === "ArrowRight") move(1);
  }}>
    <Zoom key={id} move={move}>{children}</Zoom>
    <div className="viewer-bar">
      <button disabled={disabled} onClick={remove}>Удалить</button>
      <span>{index + 1} / {count}</span>
      <button aria-label="Закрыть" onClick={close}>×</button>
    </div>
    {index > 0 && <button className="prev" aria-label="Предыдущее" onClick={() => move(-1)}>‹</button>}
    {index < count - 1 && <button className="next" aria-label="Следующее" onClick={() => move(1)}>›</button>}
  </dialog>;
}
