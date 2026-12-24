import { useEffect, useState } from "react";
import { finishPayment, pending, readCart, saveCart } from "./Cart";

type Result = {
  status: "pending" | "waiting_for_capture" | "succeeded" | "canceled";
  number: string; order: string; redirect?: string; retry?: string;
  items?: {sku: string; quantity: number}[];
};
const errors: Record<string, string> = {
  configuration: "Оплата пока не настроена.",
  discount: "Проверьте промокод и скидку.",
  discount_size: "Скидка не подходит для этой суммы.",
  item_comment: "Проверьте комментарии к товарам.",
  delivery: "Пункт изменился. Выберите доставку заново.",
  delivery_price: "Стоимость доставки изменилась. Проверьте сумму заказа.",
  price: "Цена изменилась. Проверьте сумму в корзине.",
  stock: "Изменилось наличие товаров. Проверьте корзину.",
  invalid: "Проверьте данные заказа.",
  limit: "Слишком много запросов. Повторите через минуту.",
  review: "Уточните статус у продавца перед новой оплатой.",
  changed: "Сначала проверьте начатую оплату.",
  gateway: "ЮKassa временно недоступна. Повторите запрос."
};

function newKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
}

async function request(key: string, body?: object, fresh = false): Promise<Result> {
  const response = await fetch(body ? "/api/checkout/pay" : "/api/checkout/status", {
    method: body ? "POST" : "GET",
    headers: {"Content-Type": "application/json", "X-Checkout-Key": key},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000)
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  if (!response?.ok || !result) {
    if (pending()?.key === key && fresh &&
      ["delivery", "delivery_price", "invalid", "stock", "price", "configuration", "limit", "discount", "discount_size", "item_comment"].includes(result?.error))
      saveCart(readCart(), null);
    if (body && ["stock", "price", "delivery", "delivery_price", "discount", "discount_size", "item_comment"].includes(result?.error)) {
      sessionStorage.setItem("litera.review", errors[result.error]);
      location.replace(result.error === "item_comment" ? "/checkout/contacts" :
        result.error.startsWith("discount") ? "/checkout/promo" :
        result.error.startsWith("delivery") ? "/checkout/delivery" : "/cart");
    }
    throw new Error(errors[result?.error] ?? "Не удалось проверить оплату.");
  }
  localStorage.setItem("litera.order." + result.order, key);
  return result;
}

export async function startPayment(body: object) {
  if (navigator.locks) return navigator.locks.request("litera.payment", () => submitPayment(body));
  return submitPayment(body);
}

async function submitPayment(body: object) {
  const active = pending();
  const key = active?.key ?? newKey();
  if (!active) {
    const counts = readCart();
    saveCart(counts, {key, remaining: {...counts}});
  }
  const retry = sessionStorage.getItem("litera.retry");
  const result = await request(key, {...body, retry}, !active);
  sessionStorage.removeItem("litera.retry");
  location.assign(result.redirect ?? "/checkout/result?order=" + result.order);
}

export function PaymentResult() {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  const [stopped, stop] = useState(false);
  useEffect(() => {
    let closed = false, checks = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const id = new URLSearchParams(location.search).get("order");
        const key = id ? localStorage.getItem("litera.order." + id) : pending()?.key;
        if (!key) throw new Error("Откройте заказ в браузере, где оформляли покупку.");
        const data = await request(key);
        if (closed) return;
        if (id && data.order !== id) throw new Error("Заказ не найден.");
        if (!id) history.replaceState(null, "", "/checkout/result?order=" + data.order);
        if (data.status === "succeeded" && data.items && pending()?.key === key) {
          finishPayment(key, data.items);
          sessionStorage.removeItem("litera.draft");
          sessionStorage.removeItem("litera.retry");
        } else if (data.status === "canceled" && pending()?.key === key) {
          sessionStorage.setItem("litera.retry", data.retry!);
        }
        setResult(data);
        if (data.status === "pending" || data.status === "waiting_for_capture") {
          if (++checks < 6) timer = setTimeout(check, 3500);
          else stop(true);
        }
      } catch (e) {
        if (!closed) setError(e instanceof Error ? e.message : "Ошибка оплаты");
      }
    }
    void check();
    return () => { closed = true; clearTimeout(timer); };
  }, [refresh]);

  const paid = result?.status === "succeeded";
  const canceled = result?.status === "canceled";
  function edit() {
    if (result && pending()?.key === localStorage.getItem("litera.order." + result.order)) {
      saveCart(readCart(), null);
      sessionStorage.removeItem("litera.retry");
    }
    location.assign("/cart");
  }
  return <section className="checkout-result" aria-live="polite">
    <h1>{error ? "Не удалось проверить оплату" : paid ? "Заказ оплачен" :
      canceled ? "Оплата отменена" : "Проверяем оплату"}</h1>
    {error && <p>{error}</p>}
    {result && <p>Заказ № {result.number}</p>}
    {error || stopped ? <button className="cart-add" onClick={() => {
      setError(""); stop(false); reload(refresh + 1);
    }}>Проверить снова</button> : null}
    {canceled && <>
      <a className="cart-add" href="/checkout/payment">Попробовать снова</a>
      <button className="checkout-link" onClick={edit}>Изменить заказ</button>
    </>}
    {!error && result?.redirect && <a className="cart-add" href={result.redirect}>Продолжить оплату</a>}
    <a className={paid ? "cart-add" : "shop-back"} href={paid ? "/#products" : "/cart"}>
      {paid ? "Вернуться в магазин" : "Вернуться в корзину"}
    </a>
  </section>;
}
