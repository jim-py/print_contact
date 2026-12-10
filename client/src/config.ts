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
    display: "+7 904 227-14-82",
    href: "tel:+79042271482"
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
