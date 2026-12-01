export const contactLabels = { phone: "Телефон", telegram: "Telegram", max: "MAX" } as const;
export type ContactType = keyof typeof contactLabels;

export const siteConfig = {
  brand: "PRINT",
  title: "Печатаем рядом",
  description:
    "Фотографии, цветная печать и небольшие тиражи. Напишите или позвоните — ответим по стоимости и срокам.",
  phone: {
    display: "+7 910 078-12-17",
    href: "tel:+79100781217"
  },
  telegram: {
    display: "Дмитрий",
    href: "https://t.me/JimHoleInOne"
  },
  max: {
    display: "Дмитрий",
    href: "https://max.ru/u/f9LHodD0cOJqgIL3JOPjrhvV1DjJd1qL5ZrKqRC16ZuU2T626Scyijr2qsk"
  }
} as const;
