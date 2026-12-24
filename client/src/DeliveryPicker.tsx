import { useEffect, useState } from "react";
import { money } from "./Cart";

export const services = {yandex: "Яндекс Доставка", cdek: "СДЭК", ozon: "Ozon", pickup: "Самовывоз"};
type Service = keyof typeof services;
export const carriers = ["yandex", "cdek", "ozon"] as const;
export type Rates = Record<typeof carriers[number], number> & {freeFrom: number | null};
export type Point = {id: string; address: string; lat?: number; lon?: number; hours?: string; postcode?: string};
export type Delivery = {service: Service | ""; city: string; id: string; address: string};
export type Options = {address: string; rates: Rates};
export function deliveryCost(rates: Rates, service: Service, subtotal: number) {
  if (service === "pickup" || (rates.freeFrom !== null && subtotal >= rates.freeFrom)) return 0;
  return rates[service];
}
type Suggestion = {address: string; complete: boolean};

export function validAddress(address: string) {
  return address.trim().length >= 5 && address.length <= 300 && /[а-яёa-z]/i.test(address) && /\d/.test(address);
}

function Address({value, change}: {value: string; change: (address: string) => void}) {
  const [results, setResults] = useState<Suggestion[]>([]);
  const [open, show] = useState(false);
  const [index, highlight] = useState(-1);
  const [blurred, blur] = useState(false);
  useEffect(() => {
    if (!open || value.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/checkout/address", {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({query: value}), signal: controller.signal
        });
        if (!response.ok) return;
        const rows = await response.json() as Suggestion[];
        if (!controller.signal.aborted) setResults(rows);
      } catch { /* Manual entry remains available. */ }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [value, open]);

  function edit(text: string, complete = false) {
    setResults([]);
    highlight(-1);
    show(!complete);
    change(text);
  }
  function choose(row: Suggestion) {
    edit(row.address + (row.complete ? "" : ", "), row.complete);
  }
  const visible = open && results.length > 0;
  return <div className="city-search">
    <label htmlFor="destination">Адрес дома или ближайшего ПВЗ</label>
    <input id="destination" role="combobox" autoComplete="off" maxLength={300}
      placeholder="Город, улица, дом" value={value}
      aria-expanded={visible} aria-controls="addresses"
      aria-activedescendant={visible && index >= 0 ? "address-" + index : undefined}
      onChange={e => edit(e.target.value)}
      onFocus={() => blur(false)} onBlur={() => { show(false); blur(true); }}
      onKeyDown={e => {
        if (!visible) return;
        if (e.key === "Escape") show(false);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const next = e.key === "ArrowDown" ? (index + 1) % results.length : index <= 0 ? results.length - 1 : index - 1;
          highlight(next);
          document.getElementById("address-" + next)?.scrollIntoView({block: "nearest"});
        }
        if (e.key === "Enter" && index >= 0) { e.preventDefault(); choose(results[index]); }
      }} />
    {visible && <div role="listbox" id="addresses">
      {results.map((row, i) => <div key={i} role="option" id={"address-" + i} aria-selected={index === i}
        onMouseDown={e => e.preventDefault()} onClick={() => choose(row)}>{row.address}</div>)}
    </div>}
    <small>{blurred && !validAddress(value) ? "Укажите город, улицу и номер дома" :
      "Подберём ближайший ПВЗ. Квартира не нужна."}</small>
  </div>;
}

export default function DeliveryPicker({options, delivery, select, subtotal}: {
  options: Options; delivery: Delivery; select: (delivery: Delivery) => void; subtotal: number;
}) {
  const pickup = delivery.service === "pickup";
  const {rates} = options;
  const threshold = rates.freeFrom;
  return <>
    {threshold !== null && (delivery.service ? delivery.service !== "pickup" && rates[delivery.service] > 0 :
      carriers.every(key => rates[key] > 0)) &&
      <p className="shipping-note">{subtotal >= threshold ? "Доставка бесплатно" :
        "До бесплатной доставки ещё " + money(threshold - subtotal)}</p>}
    <div className="checkout-methods">
      {(Object.keys(services) as Service[]).map(service => {
        const local = service === "pickup";
        if (local && !options.address) return null;
        const cost = deliveryCost(rates, service, subtotal);
        return <label key={service}>
          <input type="radio" name="delivery" checked={delivery.service === service}
            onChange={() => select({service, city: "", id: "", address: local ? options.address : pickup ? "" : delivery.address})} />
          {services[service]}<small>{cost === 0 ? "Бесплатно" : money(cost)}</small>
        </label>;
      })}
    </div>
    {pickup ? <p>{options.address}</p> : delivery.service &&
      <Address value={delivery.address} change={address => select({...delivery, address, city: "", id: ""})} />}
  </>;
}
