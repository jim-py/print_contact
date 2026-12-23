export const contactLabels = {
  phone: "Телефон",
  telegram: "Telegram",
  vk: "ВКонтакте",
  max: "MAX",
  ozon: "Ozon"
} as const;
export type ContactType = keyof typeof contactLabels;

export const siteConfig = {
  brand: "Литера",
  title: "Место, где идеи обретают форму на бумаге",
  description:
    "Фотографии, цветная печать и различная полиграфия. Напишите или позвоните — ответим по стоимости и срокам.",
  phone: {
    display: "+7 910 078-12-17",
    href: "tel:+79100781217"
  },
  telegram: {
    display: "@litera_print",
    href: "https://t.me/litera_print"
  },
  vk: {
    display: "vk.ru/litera_print",
    href: "https://vk.ru/litera_print"
  },
  max: {
    display: "Дмитрий",
    href: "https://max.ru/u/f9LHodD0cOJqgIL3JOPjrhvV1DjJd1qL5ZrKqRC16ZuU2T626Scyijr2qsk"
  },
  ozon: {
    display: "Магазин",
    href: "https://www.ozon.ru/seller/litera-print/"
  }
} as const;

export const deliveryFee = 500;
export const sellerDefaults = {
  name: "Архиповский Дмитрий Анатольевич",
  inn: "760606812223",
  address: "150064, г. Ярославль, проспект Дзержинского, д. 66",
  email: "dm.anatolich.work@gmail.com",
  ordering: "Выберите товары в каталоге и свяжитесь с нами для подтверждения заказа. Фотографии для печати передайте через облачное хранилище. Изготовление занимает до 5 суток.",
  delivery: "Отправляем через Яндекс Доставку, Ozon Доставку и СДЭК. Доступность доставки и срок в пути зависят от адреса и выбранной службы. Уточните их при подтверждении заказа."
};
