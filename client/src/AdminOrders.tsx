import { useEffect, useState } from "react";
import { money } from "./Cart";
import { services } from "./DeliveryPicker";
import { socialText, type Network } from "./social";

type Order = {
  test: boolean;
  number: string; created_at: string; total: string; status: "paid" | "canceled" | "awaiting_payment";
  details: {
    discount?: {code: string; saving: number};
    items: {sku: string; title: string; quantity: number; price: number; commentLabel?: string; comment?: string}[];
    contact: {name: string; phone: string; email: string; network?: Network; nickname?: string; telegram?: string; comment: string};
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
  const [confirm, setConfirm] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);

  async function remove(number: string) {
    setDeleting(true);
    setDeleteError(false);
    try {
      const res = await fetch("/api/admin/orders/" + number, {method: "DELETE"});
      if (res.status === 401) return onUnauthorized();
      if (!res.ok && res.status !== 404) throw new Error();
      setOrders(current => current?.filter(order => order.number !== number));
      setConfirm(undefined);
    } catch {
      setDeleteError(true);
    } finally { setDeleting(false); }
  }

  return <section className="admin-orders">
    <div className="admin-tools">
      <h2>Заказы</h2>
      <button disabled={deleting || (!orders && !error)} onClick={() => {
        setConfirm(undefined);
        setOrders(undefined);
        reload(refresh + 1);
      }}>Обновить</button>
    </div>
    {error ? <p role="alert">Не удалось загрузить заказы</p> : !orders ? <p>Загрузка…</p> :
      !orders.length ? <p>Заказов пока нет</p> : orders.map(order => {
        const {contact, delivery, items, discount} = order.details;
        const mail = new URLSearchParams({
          subject: "Литера · Заказ № " + order.number,
          body: "Здравствуйте!\n\nЗаказ № " + order.number + " — " + status[order.status].toLowerCase() + "."
        }).toString().replaceAll("+", "%20");
        return <details key={order.number} className="admin-order" onToggle={e => {
          if (!e.currentTarget.open && confirm === order.number && !deleting) setConfirm(undefined);
        }}>
          <summary>
            <span>№ {order.number}<time dateTime={order.created_at}>{new Date(order.created_at).toLocaleString("ru-RU", {
              dateStyle: "short", timeStyle: "short"
            })}</time></span>
            <span className={"order-state " + order.status}>{order.test && "Тест · "}{status[order.status]}</span>
            <strong>{money(Number(order.total))}</strong>
          </summary>
          <div className="order-info">
            {items.map(item => <div className="order-line" key={item.sku}>
              <span>{item.title} <small>SKU {item.sku}</small>
                {item.comment && <span className="order-answer">{item.commentLabel} — <b>{item.comment}</b></span>}
              </span><span>{item.quantity} × {money(item.price)}</span>
            </div>)}
            <div className="order-line">
              <span>{[services[delivery.service], delivery.city, delivery.address, delivery.id].filter(Boolean).join(" · ")}</span>
              <span>{money(delivery.cost)}</span>
            </div>
            {discount && <div className="order-line"><span>{discount.code}</span><span>−{money(discount.saving)}</span></div>}
            <p>{[contact.name, contact.phone, socialText(contact)].filter(Boolean).join(" · ")}
              {contact.email && <> · <a title="Подготовить письмо со статусом заказа"
                href={"mailto:" + encodeURIComponent(contact.email).replace("%40", "@") + "?" + mail}>{contact.email}</a></>}
            </p>
            {contact.comment && <p className="shop-copy">Комментарий к заказу — {contact.comment}</p>}
            {confirm !== order.number ?
              <button className="admin-quiet" disabled={deleting} onClick={() => {
                setConfirm(order.number);
                setDeleteError(false);
              }}>Удалить из списка</button> :
              <div className="order-confirm">
                <p>Удалить заказ № {order.number} из списка? Платёж останется без изменений.</p>
                {deleteError && <p role="alert">Не удалось удалить заказ. Попробуйте ещё раз.</p>}
                <button disabled={deleting} onClick={() => setConfirm(undefined)}>Отмена</button>
                <button className="admin-primary" disabled={deleting} onClick={() => void remove(order.number)}>
                  {deleting ? "Удаление…" : "Удалить"}
                </button>
              </div>}
          </div>
        </details>;
      })}
  </section>;
}
