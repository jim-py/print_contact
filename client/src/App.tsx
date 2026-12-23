import { useEffect, type ReactNode } from "react";
import { contactLabels, siteConfig, type ContactType } from "./config";
import { PriceSection, ProductsSection, useCatalog } from "./Catalog";
import { CartButton, useCart } from "./Cart";
import { ShopLinks } from "./Seller";

let visitLogged = false;
let visitKey: string | null = null;

type ContactProps = {
  contact: ContactType;
  value: string;
  href: string;
  icon: ReactNode;
  external?: boolean;
};

function visitDetails() {
  if (!visitKey && globalThis.crypto?.getRandomValues) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    visitKey = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  const search = new URLSearchParams(window.location.search);
  const promo = search.get("promo");
  search.delete("promo");
  const query = search.toString();
  return {
    visitKey,
    promo,
    path: window.location.pathname + (query ? `?${query}` : ""),
    referrer: document.referrer || null
  };
}

function sendContactClick(contact: ContactType, href: string) {
  const payload = JSON.stringify({
    contact,
    target: href,
    ...visitDetails()
  });

  // sendBeacon лучше подходит для кликов по ссылкам:
  // запрос продолжает отправляться даже когда браузер уже уходит со страницы.
  if ("sendBeacon" in navigator) {
    const blob = new Blob([payload], { type: "application/json" });
    const queued = navigator.sendBeacon("/api/contact-click", blob);

    if (queued) {
      return;
    }
  }

  void fetch("/api/contact-click", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: payload,
    keepalive: true
  }).catch(() => {
    // Ошибка аналитики не должна мешать звонку или открытию мессенджера.
  });
}

function ContactCard({
  contact,
  value,
  href,
  icon,
  external = false
}: ContactProps) {
  const enabled = Boolean(href);

  const content = (
    <>
      <span className="contact-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="contact-copy">
        <span className="contact-label">{contactLabels[contact]}</span>
        <span className="contact-value">
          {enabled ? value : "Добавьте ссылку в config.ts"}
        </span>
      </span>
      <span className="contact-arrow" aria-hidden="true">
        ↗
      </span>
    </>
  );

  if (!enabled) {
    return (
      <div className="contact-card contact-card--disabled" aria-disabled="true">
        {content}
      </div>
    );
  }

  return (
    <a
      className="contact-card"
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      onClick={() => sendContactClick(contact, href)}
    >
      {content}
    </a>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" role="img">
      <path d="M7.2 3.8 9.7 8a1 1 0 0 1-.2 1.2l-1.8 1.7a14 14 0 0 0 5.4 5.4l1.7-1.8a1 1 0 0 1 1.2-.2l4.2 2.5a1 1 0 0 1 .5 1.1l-.5 2.3a1.5 1.5 0 0 1-1.5 1.2C10 21.4 2.6 14 2.6 5.3a1.5 1.5 0 0 1 1.2-1.5l2.3-.5a1 1 0 0 1 1.1.5Z" />
    </svg>
  );
}

function TelegramIcon() {
  return (
    <svg viewBox="0 0 24 24" role="img">
      <path d="M21.5 4.2 18.7 19c-.2 1-.8 1.2-1.6.8l-4.3-3.2-2.1 2c-.2.2-.4.4-.9.4l.3-4.4 8-7.2c.4-.3-.1-.5-.5-.2l-9.9 6.2-4.3-1.3c-.9-.3-.9-.9.2-1.3l16.8-6.5c.8-.3 1.5.2 1.1 1.9Z" />
    </svg>
  );
}

export default function App() {
  const catalog = useCatalog();
  const cart = useCart(catalog);
  const trackOzon = (href: string) => sendContactClick("ozon", href);
  useEffect(() => {
    if (visitLogged) return;
    visitLogged = true;

    void fetch("/api/visit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(visitDetails()),
      keepalive: true
    }).catch(() => {
      // Логирование не должно мешать работе страницы.
    });
  }, []);

  return (
    <>
      <nav className="site-nav" aria-label="Разделы сайта">
        <a href="#home">Главная</a>
        <a href="#price">Прайс</a>
        <a href="#products">Товары</a>
        <CartButton cart={cart} />
      </nav>
      <main className="page-shell">
        <section className="hero" id="home" aria-labelledby="page-title">
          <div className="brand-row">
            <a className="brand" href="#home" aria-label={`${siteConfig.brand} — на главную`}>
              <img className="brand-mark" src="/litera-icon.png" alt="" width={54} height={54} />
              <span>{siteConfig.brand.slice(1)}</span>
            </a>
            <a className="status" href="/admin">
              <span className="status-dot" aria-hidden="true" />
              На связи
            </a>
          </div>

          <div className="hero-intro">
            <div className="hero-copy">
              <p className="kicker">С любовью к бумаге и деталям</p>
              <h1 id="page-title">{siteConfig.title}</h1>
              <p className="lead">{siteConfig.description}</p>
            </div>
            <div className="hero-art" aria-hidden="true">
              <img src="/litera-monogram.webp" alt="" width={720} height={720} />
            </div>
          </div>

          <div className="contacts" aria-label="Контакты типографии">
            <ContactCard
              contact="phone"
              value={siteConfig.phone.display}
              href={siteConfig.phone.href}
              icon={<PhoneIcon />}
            />
            <ContactCard
              contact="telegram"
              value={siteConfig.telegram.display}
              href={siteConfig.telegram.href}
              icon={<TelegramIcon />}
              external
            />
            <ContactCard
              contact="vk"
              value={siteConfig.vk.display}
              href={siteConfig.vk.href}
              icon={<span className="contact-icon-logo contact-icon-logo--vk" />}
              external
            />
            <ContactCard
              contact="max"
              value={siteConfig.max.display}
              href={siteConfig.max.href}
              icon={<span className="contact-icon-logo contact-icon-logo--max" />}
              external
            />
            <ContactCard
              contact="ozon"
              value={siteConfig.ozon.display}
              href={siteConfig.ozon.href}
              icon={<span className="contact-icon-letter">O</span>}
              external
            />
          </div>
        </section>
        <PriceSection />
        <ProductsSection catalog={catalog} cart={cart} onOpen={trackOzon} />
        <ShopLinks />
      </main>
    </>
  );
}
