import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { money } from "./Cart";
import { deliveryFee } from "./config";

const PointMap = lazy(() => import("./PointMap"));
export const services = {yandex: "Яндекс Доставка", cdek: "СДЭК", ozon: "Ozon", pickup: "Самовывоз"};
type Service = keyof typeof services;
type City = {city: string; region: string};
export type Point = {id: string; address: string; lat?: number; lon?: number; hours?: string; postcode?: string};
export type Delivery = {service: Service | ""; city: string; id: string; address: string};
export type Options = {
  address: string; error?: boolean; regions: {service: Service; city: string}[];
  locations: City[]; automatic: Service[];
};

export function enabled(options: Options | null | undefined, service: Delivery["service"], city: string) {
  return !!options && !!service && !!city && (options.regions.some(r => r.city === city && r.service === service)
    || (options.automatic.includes(service) && options.locations.some(r => r.city === city)));
}

const normalize = (s: string) => s.toLowerCase().replaceAll("ё", "е").replace(/[^а-яa-z0-9]+/g, " ").trim();

function CitySearch({options, city, change}: {
  options: Options; city: string; change: (city: string) => void;
}) {
  const [text, setText] = useState(city);
  const [open, show] = useState(false);
  const [index, highlight] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const cities = useMemo(() => {
    const list = new Map(options.locations.map(row => [row.city, row.region]));
    for (const {city} of options.regions) if (!list.has(city)) list.set(city, "");
    return Array.from(list, ([city, region]) => ({city, region, name: normalize(city)}))
      .sort((a, b) => a.city.localeCompare(b.city, "ru"));
  }, [options]);
  const term = normalize(text);
  const matches = cities.filter(c => c.name.startsWith(term));
  const results = [...matches, ...cities.filter(c => !c.name.startsWith(term) && c.name.includes(term))].slice(0, 10);
  const selecting = useRef(false);
  const choose = (value: string) => {
    selecting.current = true;
    setText(value);
    change(value);
    show(false);
    input.current?.blur();
    selecting.current = false;
  };
  return <div className="city-search">
    <label htmlFor="delivery-city">Город доставки</label>
    <input id="delivery-city" autoComplete="off" ref={input} value={text} placeholder="Начните вводить город"
      role="combobox" aria-controls="delivery-cities" aria-expanded={open} aria-autocomplete="list"
      aria-activedescendant={open && results[index] ? "city-" + index : undefined}
      onFocus={e => { show(true); highlight(0); e.target.select(); }}
      onBlur={() => {
        show(false);
        const exact = cities.find(c => c.name === term);
        if (exact && !selecting.current) { setText(exact.city); change(exact.city); }
      }}
      onChange={e => {
        setText(e.target.value);
        if (city) change("");
        show(true);
        highlight(0);
      }}
      onKeyDown={e => {
        if (e.key === "Escape") show(false);
        if (e.key === "Enter") {
          e.preventDefault();
          if (open && results[index]) choose(results[index].city);
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          show(true);
          const next = Math.max(0, Math.min(results.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
          highlight(next);
          document.getElementById("city-" + next)?.scrollIntoView({block: "nearest"});
        }
      }} />
    <div id="delivery-cities" role="listbox" aria-label="Города России" hidden={!open}>
      {results.map((c, i) => <div key={c.city} id={"city-" + i} role="option" aria-selected={i === index}
        onMouseDown={e => e.preventDefault()} onClick={() => choose(c.city)}>
        {c.city}{c.region && !c.city.includes(c.region) && <small>{c.region}</small>}
      </div>)}
      {!results.length && <div role="status">Город не найден</div>}
    </div>
  </div>;
}

function PointList({points, selected, title, choose}: {
  points: Point[]; selected: string; title: string; choose: (p: Point) => void;
}) {
  const [search, setSearch] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const words = normalize(search).split(" ");
    return points.filter(p => {
      const row = normalize([p.address, p.id, p.postcode].join(" "));
      return words.every(w => row.includes(w));
    });
  }, [search, points]);
  const current = points.find(p => p.id === selected);
  useEffect(() => {
    const container = list.current;
    if (!container) return;
    const active = container.querySelector<HTMLElement>("input:checked")?.parentElement;
    container.scrollTop = active ? active.offsetTop : 0;
  }, [selected, search]);
  return <section className="point-picker">
    <h2>ПВЗ · {title}</h2>
    {points.some(p => p.lat != null && p.lon != null) &&
      <Suspense fallback={<div className="point-map" role="status">Загрузка карты…</div>}>
        <PointMap points={filtered} selected={selected} choose={choose} />
      </Suspense>}
    <label htmlFor="point-search">Поиск по адресу</label>
    <input type="search" autoComplete="off" id="point-search" placeholder="Улица или номер дома"
      value={search} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }}
      onChange={e => setSearch(e.target.value)} />
    {current && !filtered.includes(current) && <small>Выбран пункт · {current.address}</small>}
    {!filtered.length && <p role="status">По этому адресу нет пунктов</p>}
    <div ref={list} className="pickup-list" role="radiogroup" aria-label="Пункты выдачи">
      {filtered.map(p => <label key={p.id}>
        <input type="radio" name="point" checked={selected === p.id} onChange={() => choose(p)} />
        <span>{p.address}<small>{[p.id, p.postcode, p.hours].filter(Boolean).join(" · ")}</small></span>
      </label>)}
    </div>
  </section>;
}

export default function DeliveryPicker({options, delivery, points, valid, select}: {
  options: Options; delivery: Delivery; points?: Point[] | null; valid: boolean; select: (delivery: Delivery) => void;
}) {
  const {city, service} = delivery;
  const [town, setTown] = useState(city);
  const changeCity = (value: string) => {
    setTown(value);
    if (city !== value && service !== "pickup") select({service, city: value, id: "", address: ""});
  };
  const selectMethod = (key: Service) => {
    const pickup = key === "pickup";
    select({service: key, city: pickup ? "" : town, address: pickup ? options.address : "", id: ""});
  };
  return <>
    <CitySearch options={options} city={town} change={changeCity} />
    <div className="checkout-methods">
      {(Object.keys(services) as Service[]).map(key =>
        <label key={key}>
          <input type="radio" name="service" value={key} checked={key === service}
            onChange={() => selectMethod(key)} />
          <span>{services[key]}</span>
          <small>{key === "pickup" ? "Бесплатно" : money(deliveryFee * 100)}</small>
        </label>)}
    </div>
    {service === "pickup" ? options.address ?
      <div className="checkout-point">
        <strong>{options.address}</strong><p>Согласуйте время перед приездом.</p>
        {!valid && <button className="checkout-link" type="button" onClick={() => selectMethod("pickup")}>Подтвердить адрес</button>}
      </div> : <p>Самовывоз временно недоступен</p> :
      service && (!city ? <p role="status">Выберите город из списка</p> :
        !enabled(options, service, city) ? <p role="status">{options.error ? "Не удалось загрузить пункты" :
          "Для этого города служба пока недоступна"}</p> :
        points && (points.length ? <PointList key={service + city} points={points} title={services[service]}
          selected={valid ? delivery.id : ""} choose={({id, address}) => select({service, city, id, address})} />
          : <p role="status">Нет доступных пунктов</p>))}
  </>;
}
