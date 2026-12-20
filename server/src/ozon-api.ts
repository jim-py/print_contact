import { setTimeout as pause } from "node:timers/promises";

export class SyncError extends Error {}

export function configured() {
  return Boolean(process.env.OZON_CLIENT_ID?.trim() && process.env.OZON_API_KEY?.trim());
}

async function request(url: string, label: string, options: RequestInit = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(25000) });
      if (response.ok) return response;
      await response.body?.cancel();
      if (attempt === 2 || (response.status < 500 && response.status !== 429))
        throw new SyncError(`${label} — HTTP ${response.status}`);
    } catch (error) {
      if (error instanceof SyncError) throw error;
      if (attempt === 2) throw new SyncError(`${label} — ошибка соединения`);
    }
    await pause(1000 * 2 ** attempt);
  }
}

async function seller(path: string, body: object) {
  const response = await request("https://api-seller.ozon.ru" + path, path, {
    method: "POST",
    headers: {
      "Client-Id": process.env.OZON_CLIENT_ID!.trim(),
      "Api-Key": process.env.OZON_API_KEY!.trim(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  return response.json();
}

export async function downloadImage(source: string) {
  const url = new URL(source);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".ozone.ru") || url.port || url.username || url.password)
    throw new SyncError("Недопустимый адрес фотографии");
  const response = await request(url.href, "Фото Ozon");
  const type = response.headers.get("content-type")?.split(";")[0];
  if (!type || !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(type) || !response.body)
    throw new SyncError("Неподдерживаемый формат фотографии");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 20 * 1024 * 1024) {
      await reader.cancel();
      throw new SyncError("Фото больше 20 МБ");
    }
    chunks.push(value);
  }
  if (!size) throw new SyncError("Пустое фото");
  return { type, data: Buffer.concat(chunks) };
}

type Id = string | number;
type Info = {
  id: Id; sku: Id; offer_id: string; name: string; is_archived: boolean; is_autoarchived?: boolean;
  price: string; old_price: string; currency_code: string;
  primary_image: string[] | string; images: string[];
  description_category_id: Id; type_id: Id;
  statuses?: { is_created?: boolean; status_failed?: string };
};
type Stock = { product_id: Id; stocks: { present: number; reserved: number }[] };
type Attributes = { id: Id; attributes: unknown[]; complex_attributes?: unknown[] };
export type Product = {
  id: string; sku: string; offer: string; title: string; price: number; oldPrice: number;
  stock: number; photos: string[]; description: string; categoryId: Id; typeId: Id;
  attributes: unknown[]; complexAttributes: unknown[];
};

async function listIds() {
  const ids = new Set<string>();
  let last_id = "";
  let total: number | undefined;
  do {
    const { result } = await seller("/v3/product/list", {filter: {visibility: "ALL"}, last_id, limit: 1000});
    const pageTotal = Number(result.total_items ?? result.total);
    total ??= pageTotal;
    if (!Array.isArray(result.items) || !Number.isSafeInteger(total) || total !== pageTotal)
      throw new SyncError("Изменился размер каталога Ozon");
    for (const item of result.items) {
      const id = String(item.product_id);
      if (!/^[1-9]\d*$/.test(id) || ids.has(id)) throw new SyncError("Ошибка списка товаров Ozon");
      ids.add(id);
    }
    if (ids.size === total) break;
    if (ids.size > total || !result.items.length || !result.last_id || last_id === result.last_id)
      throw new SyncError("Получен неполный каталог Ozon");
    last_id = result.last_id;
  } while (true);
  return [...ids];
}

export async function readCatalog(previous: Map<string, Product>, full: boolean, photo: (url: string) => Promise<string>) {
  const ids = await listIds();
  const products: Product[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const product_id = ids.slice(offset, offset + 100);
    const filter = {product_id, visibility: "ALL"};
    const items: Info[] = (await seller("/v3/product/info/list", {product_id})).items;
    const stocks: Stock[] = (await seller("/v4/product/info/stocks", {filter, limit: 100})).items;
    const attrs: Attributes[] = full || product_id.some(id => !previous.has(id))
      ? (await seller("/v4/product/info/attributes", {filter, limit: 100})).result : [];

    for (const id of product_id) {
      const item = items.find(row => String(row.id) === id);
      if (!item) throw new SyncError("Нет данных товара " + id);
      if (item.is_archived || item.is_autoarchived || item.statuses?.is_created === false || item.statuses?.status_failed) continue;
      const sku = String(item.sku);
      if (sku === "0") continue;
      if (!/^[1-9]\d{0,18}$/.test(sku) || !item.name || !item.offer_id)
        throw new SyncError("Неполная карточка товара " + id);
      const price = Number(item.price);
      const oldPrice = Number(item.old_price || 0);
      if (item.currency_code !== "RUB" || !Number.isFinite(price) || !Number.isFinite(oldPrice))
        throw new SyncError("Проверьте цену и валюту товара " + id);
      if (price <= 0) continue;
      const balances = stocks.find(row => String(row.product_id) === id)?.stocks;
      const stock = balances?.reduce((sum, s) => sum + Math.max(0, s.present - s.reserved), 0);
      if (stock === undefined || !Number.isSafeInteger(stock)) throw new SyncError("Нет остатков товара " + id);
      const current = {price, oldPrice, stock, sku, id, offer: item.offer_id, title: item.name};
      const saved = previous.get(id);
      if (!full && saved) {
        products.push({...saved, ...current});
        continue;
      }
      const urls = new Set([item.primary_image, item.images].flat().filter(Boolean));
      if (!urls.size) continue;
      const details = attrs.find(row => String(row.id) === id);
      if (!details) throw new SyncError("Нет характеристик товара " + id);
      const {result} = await seller("/v1/product/info/description", {product_id: id});
      if (typeof result?.description !== "string") throw new SyncError("Нет ответа по описанию товара " + id);
      const photos: string[] = [];
      for (const source of urls) photos.push(await photo(source));
      products.push({...current, photos, description: result.description,
        categoryId: item.description_category_id, typeId: item.type_id,
        attributes: details.attributes ?? [], complexAttributes: details.complex_attributes ?? []});
    }
  }
  return products;
}
