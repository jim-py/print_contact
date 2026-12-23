import { useEffect, useState } from "react";
import { money } from "./Cart";
import { services } from "./DeliveryPicker";

type Order = {
  number: string; created_at: string; total: string; status: "paid" | "canceled" | "awaiting_payment";
  details: {
    items: {sku: string; title: string; quantity: number; price: number}[];
    contact: {name: string; phone: string; email: string; telegram: string; comment: string};
    delivery: {service: keyof typeof services; city: string; address: string; id: string; cost: number};
  };
};
const status = {paid: "Оплачен", canceled: "Оплата отменена", awaiting_payment: "Ожидает оплаты"};

export default function AdminOrders({onUnauthorized}: {onUnauthorized: () => void}) {
  const [orders, setOrders] = useState<Order[]>();
  const [error, setError] = useState(false);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    fetch("/api/admin/orders", {signal: controller.signal}).then(async res => {
      if (res.status === 401) return onUnauthorized();
      if (!res.ok) throw new Error();
      setOrders(await res.json());
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [onUnauthorized, refresh]);
  return <section className="shop-page">
    <h2>Заказы</h2>
    <p>Последние 100 заказов · Тестовый режим</p>
    <button type="button" onClick={() => reload(refresh + 1)}>Обновить</button>
    {error ? <p role="alert">Не удалось загрузить заказы</p> : !orders ? <p>Загрузка…</p> :
      !orders.length ? <p>Заказов пока нет</p> : orders.map(order => {
        const {contact, delivery, items} = order.details;
        return <details key={order.number} className="admin-order">
          <summary>№ {order.number} · {new Date(order.created_at).toLocaleString("ru-RU")} · {status[order.status]} · {money(Number(order.total))}</summary>
          {items.map(item => <p key={item.sku}>{item.title} ({item.sku}) · {item.quantity} × {money(item.price)}</p>)}
          <p>{[services[delivery.service], delivery.city, delivery.address, delivery.id, money(delivery.cost)].filter(Boolean).join(" · ")}</p>
          <p>{[contact.name, contact.phone, contact.email, contact.telegram && "@" + contact.telegram].filter(Boolean).join(" · ")}</p>
          <p className="shop-copy">{contact.comment}</p>
        </details>;
      })}
  </section>;
}
