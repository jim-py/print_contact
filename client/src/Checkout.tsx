import { useEffect, useRef, useState, type FormEvent } from "react";
import { useCatalog } from "./Catalog";
import { CartItems, money, pending, saveCart, useCart } from "./Cart";
import { deliveryFee } from "./config";
import { ShopLinks } from "./Seller";
import { PaymentResult, startPayment } from "./Payment";
import "./checkout.css";

const paths = ["/cart", "/checkout/delivery", "/checkout/contacts", "/checkout/payment"];
const steps = ["Корзина", "Доставка", "Контакты", "Оплата"];
export const services = {yandex: "Яндекс Доставка", ozon: "Ozon", cdek: "СДЭК", pickup: "Самовывоз"};
type Service = keyof typeof services;
type Point = {id: string; address: string};
type Region = {service: Service; city: string};
type Options = {regions: Region[]; address: string; error?: boolean};
const empty = {name: "", phone: "", email: "", telegram: "", comment: ""};
type Contact = typeof empty;
type Draft = {delivery: Point & {service: Service | ""; city: string}; contact: Contact};
const blank = {city: "", id: "", address: ""};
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
      && Object.keys(services).includes(saved.delivery.service)) return saved;
  } catch { /* Start with an empty form. */ }
  return {delivery: {...blank, service: ""}, contact: empty};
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
  const {service, city, id, address} = delivery;
  const pickup = service === "pickup";
  const options = useData<Options>(step ? "/api/checkout/delivery" : "", refresh);
  const cities = options?.regions.filter(r => r.service === service).map(r => r.city) ?? [];
  const query = step && city && cities.includes(city) && service && !pickup
    ? "/api/checkout/points?" + new URLSearchParams({service, city}) : "";
  const points = useData<Point[]>(query, refresh);
  const valid = pickup ? !!options?.address && address === options.address :
    !!query && !!points?.some(p => p.id === id && p.address === address);
  const loading = step > 0 && (options === undefined || (!!query && points === undefined));
  const failed = options === null || (!!query && points === null);
  const errors = validate(contact);
  const cost = pickup ? 0 : deliveryFee * 100;
  const total = cart.total + (step && service ? cost : 0);
  const changed = !cart.loading && Object.entries(cart.counts).some(([sku, n]) =>
    !cart.items.some(i => i.product.sku === sku && cart.quantity(i.product) === n));
  const allowed = !cart.items.length || changed ? 0 : !valid ? 1 : Object.keys(errors).length ? 2 : 3;

  useEffect(() => {
    if (!cart.loading && !loading && step > allowed) location.replace(paths[allowed]);
  }, [cart.loading, loading, allowed]);
  function update(next: Draft) {
    setDraft(next);
    try { sessionStorage.setItem("litera.draft", JSON.stringify(next)); }
    catch { setMessage("Разрешите хранение данных в браузере"); }
  }
  function select(next: Draft["delivery"]) { update({...draft, delivery: next}); }
  async function proceed(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current) return;
    if (step === 2 && Object.keys(errors).length) {
      submit(true);
      e.currentTarget.querySelector<HTMLElement>('[name="' + Object.keys(errors)[0] + '"]')?.focus();
      return;
    }
    if (step === 1 && !valid) return;
    if (step < 3) return location.assign(paths[step + 1]);
    if (allowed !== 3 || loading) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await startPayment({...draft, expectedTotal: total, items: cart.items.map(({product, subtotal}) =>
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
    <h1>{steps[step]}</h1>
    {message && step < 3 && <p role="alert">{message}</p>}
    {resume && <p><a href="/checkout/result">Проверить начатую оплату →</a></p>}
    {step === 0 && changed && <p role="alert">Остатки изменились. Проверьте доступное количество.{" "}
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
          <div className="checkout-methods">
            {(Object.keys(services) as Service[]).map(key =>
              <label key={key}>
                <input type="radio" name="service" disabled={!options} checked={key === service}
                  onChange={() => select({...blank, service: key, address: key === "pickup" ? options?.address ?? "" : ""})} />
                <span>{services[key]}</span>
                <small>{key === "pickup" ? "Бесплатно" : money(deliveryFee * 100)}</small>
              </label>)}
          </div>
          {options && service && (pickup ? options.address ?
            <div className="checkout-point">
              <strong>{options.address}</strong><p>Согласуйте время перед приездом.</p>
              {!valid && <button className="checkout-link" type="button" onClick={() => select({...blank, service, address: options.address})}>Подтвердить адрес</button>}
            </div> : <p>Самовывоз временно недоступен</p> :
            !cities.length ? <p role="status">{options.error ? "Не удалось загрузить пункты" : "Служба временно недоступна"}</p> :
            <div className="admin-form checkout-fields">
              <label>Населённый пункт
                <select value={cities.includes(city) ? city : ""} onChange={e => select({...blank, service, city: e.target.value})}>
                  <option value="">Выберите город</option>
                  {cities.map(c => <option key={c}>{c}</option>)}
                </select>
              </label>
              {points && (points.length ? <label>Пункт выдачи
                <select value={valid ? id : ""} onChange={e => select({...delivery,
                  ...(points.find(p => p.id === e.target.value) ?? {id: "", address: ""})})}>
                  <option value="">Выберите пункт</option>
                  {points.map(p => <option key={p.id} value={p.id}>{p.address}</option>)}
                </select>
                {valid && <small>{address}</small>}
              </label> : <p>Нет доступных пунктов</p>)}
            </div>)}
          {loading && <p role="status">Загрузка…</p>}
          {failed && <p role="alert">Ошибка загрузки. <button className="checkout-link" type="button"
            onClick={() => reload(refresh + 1)}>Повторить</button></p>}
        </>}
        {step === 2 && <div className="admin-form seller-form checkout-fields">
          <p>Обязательны только имя и телефон</p>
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
        {step === 3 && <div className="checkout-review">
          <h2><a href="/cart">Товары</a></h2>
          {cart.items.map(({product, subtotal}) => <p className="checkout-row" key={product.sku}>
            <span>{product.title} × {cart.quantity(product)}</span><strong>{money(subtotal)}</strong></p>)}
          <h2><a href={paths[1]}>{service && services[service]}</a></h2>
          <p>{city && !address.includes(city) && city + ", "}{address}</p>
          <h2><a href={paths[2]}>Контакты</a></h2>
          <p>{contact.name} · {contact.phone}</p>
          <p>{[contact.email, contact.telegram].filter(Boolean).join(" · ")}</p>
          <p className="shop-copy">{contact.comment}</p>
        </div>}
      </div>
      <aside className="checkout-total">
        <div className="checkout-row"><span>Товары</span><span>{money(cart.total)}</span></div>
        {step > 0 && service && <div className="checkout-row"><span>{pickup ? "Самовывоз" : "Доставка"}</span>
          <span>{pickup ? "Бесплатно" : money(cost)}</span></div>}
        <strong className="checkout-row"><span>Итого</span><span>{money(total)}</span></strong>
        {step === 3 && <small>Тестовая оплата через ЮKassa</small>}
        <button className="cart-add" type="submit" disabled={busy || changed || (step === 1 && (!valid || loading))}>
          {busy ? "Подождите…" : ["К оформлению", "Далее", "К оплате", "Оплатить " + money(total)][step]}
        </button>
        {message && step === 3 && <p role="alert">{message} <a href="/cart">В корзину</a></p>}
        <a className="checkout-back" href={step ? paths[step-1] : "/#products"}>{step ? "Назад" : "К товарам"}</a>
      </aside>
    </form>}
  </>;
}
