import { useEffect, useState, type FormEvent } from "react";
import { sellerDefaults, siteConfig } from "./config";
import { money } from "./Cart";
import { carriers, services, type Rates } from "./DeliveryPicker";

type Profile = {
  name: string; inn: string; address: string; email: string;
  ordering: string; delivery: string;
};

function useProfile() {
  const [profile, setProfile] = useState<Profile | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/seller", {signal: controller.signal}).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(data => setProfile(data ?? sellerDefaults)).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);
  return { profile, failed, setProfile };
}

function useDeliveryRates() {
  const [rates, setRates] = useState<Rates | null>();
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/delivery-cost", {signal: controller.signal}).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!controller.signal.aborted) setRates(data);
    }).catch(() => { if (!controller.signal.aborted) setRates(null); });
    return () => controller.abort();
  }, []);
  return {rates, setRates};
}

function priceText(value: number | null) {
  return value === null ? "" : String(value / 100).replace(".", ",");
}

function ratesText(rates: Rates | null | undefined) {
  if (!rates) return "Стоимость доставки указана при оформлении.";
  if (carriers.every(key => rates[key] === 0)) return "Доставка бесплатная.";
  const prices = carriers.map(key => services[key] + " — " + (rates[key] ? money(rates[key]) : "бесплатно"));
  return prices.join(", ") + "." + (rates.freeFrom === null ? "" :
    " Бесплатная доставка при заказе товаров от " + money(rates.freeFrom) + " до применения промокода.");
}

function DeliveryPrice({onUnauthorized}: {onUnauthorized: () => void}) {
  const {rates, setRates} = useDeliveryRates();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const next: Rates = {yandex: 0, cdek: 0, ozon: 0, freeFrom: null};
    for (const key of [...carriers, "freeFrom"] as const) {
      const text = String(form.get(key)).trim();
      if (key === "freeFrom" && !text) continue;
      const value = Math.round(Number(text.replace(",", ".")) * 100);
      if (!/^\d{1,8}([.,]\d{1,2})?$/.test(text) || value > 2147483647)
        return setMessage("Укажите сумму от 0 до 21 474 836,47 ₽.");
      if (key === "freeFrom" && !value) return setMessage("Укажите порог больше нуля или оставьте поле пустым.");
      next[key] = value;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/delivery-cost", {
        method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(next)
      });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) throw new Error();
      setRates(next);
      setMessage("Сохранено");
    } catch { setMessage("Не удалось сохранить стоимость доставки."); }
    finally { setBusy(false); }
  }
  if (rates === null) return <p role="alert">Не удалось загрузить стоимость доставки.</p>;
  if (rates === undefined) return <p>Загрузка…</p>;
  return <form className="delivery-price" onSubmit={save} onChange={() => setMessage("")}>
    <h2>Доставка</h2>
    {carriers.map(key => <label key={key}>{services[key]}, ₽
      <input className="admin-search" name={key} required inputMode="decimal" disabled={busy}
        defaultValue={priceText(rates[key])} />
    </label>)}
    <label>Бесплатно от, ₽
      <input className="admin-search" name="freeFrom" inputMode="decimal" disabled={busy}
        placeholder="Без порога" defaultValue={priceText(rates.freeFrom)} />
    </label>
    <button className="admin-primary" disabled={busy}>{busy ? "Сохранение…" : "Сохранить"}</button>
    {message && <small role="status">{message}</small>}
  </form>;
}

export function AdminSeller({ onUnauthorized }: { onUnauthorized: () => void }) {
  return <>
    <DeliveryPrice onUnauthorized={onUnauthorized} />
    <SellerDetails onUnauthorized={onUnauthorized} />
  </>;
}

function SellerDetails({ onUnauthorized }: { onUnauthorized: () => void }) {
  const { profile, failed, setProfile } = useProfile();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/seller", {
        method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)
      });
      if (response.status === 401) return onUnauthorized();
      if (response.status === 400) return setMessage("Проверьте заполнение полей, ИНН и почту.");
      if (!response.ok) throw new Error();
      setProfile(await response.json());
      setMessage("Данные опубликованы.");
    } catch {
      setMessage("Не удалось сохранить данные. Повторите попытку.");
    } finally { setBusy(false); }
  }

  if (failed) return <p role="alert">Не удалось загрузить реквизиты. Обновите страницу.</p>;
  if (profile === undefined) return <p>Загрузка…</p>;
  return <>
    <h2>Реквизиты и получение заказа</h2>
    <form className="admin-form seller-form" onSubmit={publish} onChange={() => setMessage("")}>
      <p>Все поля будут видны покупателям на сайте.</p>
      <label>ФИО самозанятого<input name="name" required maxLength={160} defaultValue={profile?.name} /></label>
      <label>ИНН<input name="inn" required inputMode="numeric" pattern="[0-9]{12}" title="12 цифр" maxLength={12} defaultValue={profile?.inn} /></label>
      <label>Почтовый адрес и самовывоз<input name="address" required maxLength={400} defaultValue={profile?.address} /></label>
      <label>Электронная почта<input type="email" name="email" required maxLength={254} defaultValue={profile?.email} /></label>
      <label>Заказ, передача файлов и срок изготовления<textarea name="ordering" rows={5} required maxLength={700} defaultValue={profile?.ordering} /></label>
      <label>Условия доставки<textarea name="delivery" rows={5} required maxLength={1200} defaultValue={profile?.delivery} /></label>
      <button disabled={busy}>{busy ? "Сохранение…" : "Опубликовать"}</button>
      {message && <p role="status">{message}</p>}
      {profile && <a href="/requisites" target="_blank" rel="noreferrer">Проверить реквизиты ↗</a>}
    </form>
  </>;
}

const pages = {
  "/delivery": "Получение заказа",
  "/agreement": "Пользовательское соглашение",
  "/requisites": "Реквизиты"
};

type Page = keyof typeof pages;
export function publicPage(path: string) {
  const key = path.replace(/\/$/, "");
  return Object.hasOwn(pages, key) ? key as Page : null;
}

export function ShopLinks({ current }: { current?: Page }) {
  return <nav className="shop-links" aria-label="Покупателям">
    {Object.entries(pages).map(([url, label]) =>
      <a key={url} href={url} aria-current={current === url ? "page" : undefined}>{label}</a>)}
  </nav>;
}

function Contacts({profile}: {profile: Profile}) {
  return <dl className="shop-contacts">
      <div><dt>Самозанятый</dt><dd>{profile.name}</dd></div>
      <div><dt>ИНН</dt><dd>{profile.inn}</dd></div>
      <div><dt>Почтовый адрес</dt><dd>{profile.address}</dd></div>
      <div><dt>Электронная почта</dt><dd><a href={"mailto:" + profile.email}>{profile.email}</a></dd></div>
    <div><dt>Телефон</dt><dd><a href={siteConfig.phone.href}>{siteConfig.phone.display}</a></dd></div>
    <div><dt>Telegram</dt><dd><a href={siteConfig.telegram.href}>{siteConfig.telegram.display}</a></dd></div>
  </dl>;
}

function Agreement({rates}: {rates: Rates | null | undefined}) {
  return <>
    <h2>Условия заказа</h2>
    <p>На сайте «Литера» можно выбрать печатную продукцию и услуги типографии.
      Сведения об исполнителе и контакты для обращений указаны в <a href="/requisites">реквизитах</a>.</p>
    <p>Добавление товаров в корзину сохраняет выбор в вашем браузере. Чтобы передать заказ исполнителю,
      свяжитесь с ним и согласуйте состав заказа, количество, макет, срок изготовления и <a href="/delivery">способ получения</a>.</p>
    <h2>Стоимость и расчёты</h2>
    <p>Цены указаны в рублях. Корзина показывает стоимость выбранных товаров без доставки.
      {ratesText(rates)} Работы с пометкой «от» рассчитываются отдельно до начала работ.
      При переходе на Ozon оформление и оплата проходят на площадке по её условиям.</p>
    <h2>Материалы для печати</h2>
    <p>Фотографии принимаются через облачное хранилище. Передавайте только материалы, которые вы вправе использовать для печати.
      До изготовления проверьте текст, размер, кадрирование и количество экземпляров.
      Печать выполняется по согласованным параметрам.</p>
    <h2>Отмена и возврат</h2>
    <p>Для отмены заказа или обращения по качеству <a href="/requisites">свяжитесь с исполнителем</a>.
      Укажите дату заказа, состав и ваше требование. Если есть дефект, можно приложить фотографию.</p>
    <p>От работ или услуг можно отказаться в любое время с оплатой фактически понесённых исполнителем
      расходов, связанных с выполнением заказа.</p>
    <p>От готового товара, купленного дистанционно, можно отказаться до передачи, а после получения — в течение
      семи дней при сохранении его товарного вида и потребительских свойств. Если при передаче товара информация
      о порядке и сроках возврата не предоставлена в письменной форме, срок составляет три месяца.</p>
    <p>Исключение для товара надлежащего качества действует, если он имеет индивидуально определённые свойства
      и может использоваться только заказавшим его покупателем. При недостатках товара или работы сохраняются
      права, предусмотренные законодательством РФ.</p>
  </>;
}

export function ShopPage({page}: {page: Page}) {
  const {rates} = useDeliveryRates();
  const {profile: saved} = useProfile();
  const profile = saved ?? sellerDefaults;
  useEffect(() => { document.title = pages[page] + " — Литера"; }, [page]);
  return <main className="page-shell">
    <article className="shop-page">
      <a className="shop-back" href="/">← Литера</a>
      <h1>{pages[page]}</h1>
      {page === "/requisites" && <Contacts profile={profile} />}
      {page === "/delivery" && <>
        <h2>Заказ в типографии</h2>
        <p className="shop-copy">{profile.ordering}</p>
        <p><a href={siteConfig.telegram.href}>Написать в Telegram</a> · <a href={siteConfig.phone.href}>{siteConfig.phone.display}</a></p>
        <h2>Доставка</h2>
        <p>{ratesText(rates)}</p>
        <p className="shop-copy">{profile.delivery}</p>
        <h2>Самовывоз</h2>
        <p>{profile.address}. Перед приездом согласуйте время получения.</p>
        <h2>Заказ на Ozon</h2>
        <p>При покупке через <a href={siteConfig.ozon.href}>наш магазин на Ozon</a> выберите способ получения при оформлении.
          Площадка покажет доступные варианты, стоимость и дату доставки для вашего адреса.</p>
      </>}
      {page === "/agreement" && <Agreement rates={rates} />}
      <ShopLinks current={page} />
    </article>
  </main>;
}
