import { useEffect, useRef, useState, type FormEvent } from "react";
import { useCatalog } from "./Catalog";
import { CartItems, money, pending, saveCart, useCart } from "./Cart";
import DeliveryPicker, { deliveryCost, validAddress, services, type Delivery, type Options } from "./DeliveryPicker";
import { ShopLinks } from "./Seller";
import { PaymentResult, startPayment } from "./Payment";
import "./checkout.css";

const paths = ["/cart", "/checkout/delivery", "/checkout/promo", "/checkout/contacts", "/checkout/payment"];
const steps = ["Корзина", "Доставка", "Акции", "Контакты", "Оплата"];
const empty = {name: "", phone: "", email: "", telegram: "", comment: ""};
type Contact = typeof empty;
type Draft = {delivery: Delivery; contact: Contact; code?: string};
const fields = [
  ["name", "Имя", "text", "given-name", 100],
  ["phone", "Телефон", "tel", "tel", 32],
  ["email", "Почта", "email", "email", 254],
  ["telegram", "Telegram", "text", "off", 33],
  ["comment", "Комментарий", "text", "off", 1000]
] as const;

function loadDraft(): Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem("litera.draft") ?? "null");
    if (saved && Object.keys(empty).every(k => typeof saved.contact[k] === "string")
      && typeof saved.delivery.address === "string" && (!saved.code || typeof saved.code === "string")
      && (saved.delivery.service === "" || Object.keys(services).includes(saved.delivery.service))) {
      if (saved.delivery.service !== "pickup") {
        saved.delivery.city = "";
        saved.delivery.id = "";
      }
      return saved;
    }
  } catch { /* Start with an empty form. */ }
  return {delivery: {city: "", address: "", id: "", service: ""}, contact: empty};
}

function validate(c: Contact) {
  const errors: Partial<Record<keyof Contact, string>> = {};
  if (!c.name.trim()) errors.name = "Введите имя";
  if (!/^(?:\+7|7|8)[3489]\d{9}$/.test(c.phone.trim().replace(/[ ()-]/g, "")))
    errors.phone = "Введите номер в формате +7 900 000-00-00";
  if (c.email.trim() && !/^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(c.email.trim()))
    errors.email = "Проверьте адрес почты";
  if (c.telegram.trim() && !/^@?[a-z][a-z0-9_]{4,31}$/i.test(c.telegram.trim()))
    errors.telegram = "Проверьте имя пользователя";
  return errors;
}

function useData<T>(url: string, refresh: number) {
  const [data, set] = useState<{url: string; value: T | null}>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    set(undefined);
    fetch(url, {signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)])})
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(value => { if (!controller.signal.aborted) set({url, value}); })
      .catch(() => { if (!controller.signal.aborted) set({url, value: null}); });
    return () => controller.abort();
  }, [url, refresh]);
  return data?.url === url ? data.value : undefined;
}

const path = location.pathname.replace(/\/$/, "");
const step = path === "/checkout" ? 1 : paths.indexOf(path);

export default function Checkout() {
  useEffect(() => {
    document.title = (steps[step] ?? "Результат оплаты") + " — Литера";
    const restore = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  return <main className="page-shell">
    <article className="shop-page checkout">
      <a className="shop-back" href="/#products">← Литера</a>
      {step < 0 ? <PaymentResult /> : <OrderForm />}
      <ShopLinks />
    </article>
  </main>;
}

function OrderForm() {
  const cart = useCart(useCatalog());
  const [draft, setDraft] = useState(loadDraft);
  const [refresh, reload] = useState(0);
  const [message, setMessage] = useState(() => {
    try { return sessionStorage.getItem("litera.review") ?? ""; }
    catch { return ""; }
  });
  useEffect(() => {
    if (message) sessionStorage.removeItem("litera.review");
  }, []);
  const [submitted, submit] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const {contact, delivery} = draft;
  const {service, address} = delivery;
  const pickup = service === "pickup";
  const options = useData<Options>(step ? "/api/checkout/delivery" : "", refresh);
  const valid = pickup ? !!options?.address && address === options.address : !!service && validAddress(address);
  const loading = step > 0 && options === undefined;
  const failed = options === null;
  const errors = validate(contact);
  const cost = options && service ? deliveryCost(options.rates, service, cart.total) : 0;
  const gross = cart.total + (step && service ? cost : 0);
  const [text, setText] = useState(draft.code ?? "");
  const [attempt, retry] = useState(0);
  const code = step >= 2 ? draft.code ?? "" : "";
  const [quote, setQuote] = useState<{code: string; gross: number; saving: number; error?: string}>();
  const result = code && quote?.code === code && quote.gross === gross ? quote : undefined;
  const verifying = !!code && !result;
  const total = gross - (result?.saving ?? 0);
  useEffect(() => {
    if (!code || cart.loading || !gross || loading || failed) return;
    const controller = new AbortController();
    const key = pending()?.key;
    fetch("/api/checkout/discount", {
      method: "POST", headers: {"Content-Type": "application/json", ...(key && {"X-Checkout-Key": key})},
      body: JSON.stringify({code, gross}),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    }).then(async response => {
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (response.ok) setQuote({code, gross, saving: data.saving});
      else setQuote({code, gross, saving: 0, error: data.error === "discount_size" ?
        "Скидка не подходит для этой суммы" : data.error === "discount" ? "Промокод не действует" : "Попробуйте позже"});
    }).catch(() => {
      if (!controller.signal.aborted) setQuote({code, gross, saving: 0, error: "Не удалось проверить промокод"});
    });
    return () => controller.abort();
  }, [code, gross, cart.loading, loading, failed, attempt]);
  const changed = !cart.loading && Object.entries(cart.counts).some(([sku, n]) =>
    !cart.items.some(i => i.product.sku === sku && cart.quantity(i.product) === n));
  const allowed = !cart.items.length || changed ? 0 : !valid || failed ? 1 :
    result?.error ? 2 : Object.keys(errors).length ? 3 : 4;

  useEffect(() => {
    if (!cart.loading && !loading && step > allowed) location.replace(paths[allowed]);
  }, [cart.loading, loading, allowed]);
  function update(next: Draft) {
    setDraft(next);
    try { sessionStorage.setItem("litera.draft", JSON.stringify(next)); }
    catch { setMessage("Разрешите хранение данных в браузере"); }
  }
  function select(next: Draft["delivery"]) { update({...draft, delivery: next}); }
  function applyCode() {
    const next = text.trim().toUpperCase();
    setText(next);
    setQuote(undefined);
    retry(a => a + 1);
    update({...draft, code: next});
  }
  async function proceed(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current || verifying || changed) return;
    if (step === 2 && (result?.error || text.trim() !== code)) return applyCode();
    if (step === 3 && Object.keys(errors).length) {
      submit(true);
      e.currentTarget.querySelector<HTMLElement>('[name="' + Object.keys(errors)[0] + '"]')?.focus();
      return;
    }
    if (step === 1 && (!valid || failed || loading)) return;
    if (step < 4) return location.assign(paths[step + 1]);
    if (allowed !== 4 || loading) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await startPayment({...draft, expectedDelivery: cost, expectedDiscount: result?.saving, expectedTotal: total, items: cart.items.map(({product, subtotal}) =>
        ({sku: product.sku, quantity: cart.quantity(product), expectedPrice: subtotal / cart.quantity(product)}))});
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось создать платёж");
      sending.current = false;
      setBusy(false);
    }
  }

  if (cart.loading || (step > 1 && (loading || step > allowed))) return <p role="status">Загрузка…</p>;
  const resume = pending();
  return <>
    <nav className="checkout-progress" aria-label="Оформление заказа">
      {steps.map((label, i) => i < step ? <a key={label} href={paths[i]}>{label}</a> :
        <span key={label} aria-current={step === i ? "step" : undefined}>{label}</span>)}
    </nav>
    <h1>{step === 2 ? "Промокод и акции" : steps[step]}</h1>
    {message && step < 4 && <p role="alert">{message}</p>}
    {resume && <p><a href="/checkout/result">Проверить начатую оплату →</a></p>}
    {step === 0 && changed && <p role="alert">Состав корзины изменился. Проверьте товары и количество.{" "}
      <button className="checkout-link" onClick={() => {
        saveCart(Object.fromEntries(cart.items.map(({product}) => [product.sku, cart.quantity(product)])));
        location.reload();
      }}>Обновить корзину</button></p>}
    {!cart.items.length ? <div className="checkout-empty"><p>Корзина пуста</p>
      <a className="cart-add" href="/#products">К товарам</a></div> :
    <form onSubmit={proceed} noValidate className="checkout-body">
      <div>
        {step === 0 && <CartItems cart={cart} />}
        {step === 1 && <>
          {options && <DeliveryPicker options={options} delivery={delivery} select={select} subtotal={cart.total} />}
          {loading && <p role="status">Загрузка…</p>}
          {failed && <p role="alert">Ошибка загрузки. <button className="checkout-link" type="button"
            onClick={() => reload(refresh + 1)}>Повторить</button></p>}
        </>}
        {step === 2 && <div className="checkout-code">
          <input className="admin-search" aria-label="Промокод" placeholder="Промокод" autoComplete="off"
            value={text} maxLength={32} onChange={e => {
              setText(e.target.value);
              if (code) update({...draft, code: ""});
              setQuote(undefined);
            }} />
          {text && <button className="checkout-link" type="button" onClick={() => {
            setText(""); setQuote(undefined); update({...draft, code: ""});
          }}>{result?.saving ? "Убрать" : "Очистить"}</button>}
          {result?.error && <small role="alert">{result.error}</small>}
        </div>}
        {step === 3 && <div className="admin-form seller-form checkout-fields">
          {fields.map(([name, label, type, autoComplete, maxLength]) => {
            const props = {name, autoComplete, maxLength, value: contact[name],
              required: name === "name" || name === "phone", "aria-invalid": submitted && !!errors[name],
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                update({...draft, contact: {...contact, [name]: e.target.value}})};
            return <label key={name}>{label}
              {name === "comment" ? <textarea {...props} rows={3} /> :
                <input {...props} type={type} placeholder={name === "phone" ? "+7" : undefined} />}
              {submitted && errors[name] && <small role="alert">{errors[name]}</small>}
            </label>;
          })}
        </div>}
        {step === 4 && <div className="checkout-review">
          <h2><a href="/cart">Товары</a></h2>
          {cart.items.map(({product, subtotal}) => <p className="checkout-row" key={product.sku}>
            <span>{product.title} × {cart.quantity(product)}</span><strong>{money(subtotal)}</strong></p>)}
          <h2><a href={paths[1]}>{service && services[service]}</a></h2>
          <p>{address}</p>
          <h2><a href={paths[3]}>Контакты</a></h2>
          <p>{contact.name} · {contact.phone}</p>
          <p>{[contact.email, contact.telegram].filter(Boolean).join(" · ")}</p>
          <p className="shop-copy">{contact.comment}</p>
        </div>}
      </div>
      <aside className="checkout-total">
        <div className="checkout-row"><span>Товары</span><span>{money(cart.total)}</span></div>
        {step > 0 && service && <div className="checkout-row"><span>{pickup ? "Самовывоз" : "Доставка"}</span>
          <span>{!options ? "—" : cost === 0 ? "Бесплатно" : money(cost)}</span></div>}
        {!!result?.saving && <div className="checkout-row"><a href={paths[2]}>{code}</a>
          <span>−{money(result.saving)}</span></div>}
        <strong className="checkout-row" aria-live="polite"><span>Итого</span><span>{verifying || loading || failed ? "…" : money(total)}</span></strong>
        <button className="cart-add" type="submit" disabled={busy || verifying || changed || (step === 1 && (!valid || loading || failed))}>
          {busy || verifying ? "Подождите…" : ["К оформлению", "Далее",
            text.trim() !== code || result?.error ? "Применить промокод" : "Далее", "К оплате", "Оплатить " + money(total)][step]}
        </button>
        {message && step === 4 && <p role="alert">{message} <a href="/cart">В корзину</a></p>}
        <a className="checkout-back" href={step ? paths[step-1] : "/#products"}>{step ? "Назад" : "К товарам"}</a>
      </aside>
    </form>}
  </>;
}
