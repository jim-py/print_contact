import { useLayoutEffect, useRef, type ReactNode } from "react";
import Sortable from "sortablejs";

function moved<T>(items: T[], from: number, to: number) {
  const next = items.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

type Props<T> = {
  items: T[];
  identify: (item: T) => string;
  label: (item: T) => string;
  children: (item: T, index: number) => ReactNode;
  onMove: (items: T[]) => void;
  disabled: boolean;
  onDragging?: (active: boolean) => void;
  level: "card" | "variant" | "editor";
};

export default function SortList<T>(props: Props<T>) {
  const {items, identify, label, children, disabled, level} = props;
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const locked = disabled || items.length < 2;
  useLayoutEffect(() => {
    if (locked) return;
    const sortable = Sortable.create(list.current!, {
      handle: ".grip-" + level,
      animation: 150,
      direction: "vertical",
      fallbackTolerance: 4,
      ghostClass: "sort-ghost",
      onStart() { latest.current.onDragging?.(true); },
      onEnd({from, item, oldIndex, newIndex}) {
        const current = latest.current;
        current.onDragging?.(false);
        if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return;
        // Restore the DOM before React moves the keyed rows, retaining input drafts and open groups.
        item.remove();
        from.insertBefore(item, from.children[oldIndex] ?? null);
        current.onMove(moved(current.items, oldIndex, newIndex));
      }
    });
    return () => sortable.destroy();
  }, [level, locked]);
  return <div ref={list} className={"sort-list sort-" + level}>
    {items.map((item, index) => <div key={identify(item)} className="sort-entry">
      <button type="button" className={"sort-grip grip-" + level} aria-disabled={locked} disabled={items.length < 2}
        title="Перетащите или используйте стрелки ↑ ↓" aria-label={"Переместить — " + label(item)}
        aria-keyshortcuts="ArrowUp ArrowDown" onKeyDown={e => {
          if (locked || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          const target = index + (e.key === "ArrowDown" ? 1 : -1);
          if (target >= 0 && target < items.length) props.onMove(moved(items, index, target));
        }}>
        <svg width="16" height="22" viewBox="0 0 16 22" fill="currentColor" aria-hidden="true">
          {[4, 11, 18].map(y => <g key={y}><circle cx="5" cy={y} r="1.7" /><circle cx="11" cy={y} r="1.7" /></g>)}
        </svg>
      </button>
      {children(item, index)}
    </div>)}
  </div>;
}
