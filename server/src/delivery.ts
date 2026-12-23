import { readFile } from "node:fs/promises";
import { pool } from "./storage.js";

type Service = "yandex" | "ozon" | "cdek";
type Point = { id: string; address: string };
type Region = { service: Service; city: string; cityCode?: number; points?: Point[] };

export class CheckoutError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export function field(value: unknown, limit: number) {
  if (typeof value !== "string" || value.length > limit || value.includes("\0") || /[\uD800-\uDFFF]/u.test(value))
    throw new CheckoutError(400, "invalid");
  return value.trim();
}

function regions(): Region[] {
  const data = JSON.parse(process.env.DELIVERY_POINTS || "[]");
  if (!Array.isArray(data)) throw new Error();
  const names = new Set<string>();
  return data.map(r => {
    const city = field(r.city, 120);
    const key = r.service + ":" + city;
    if (!city || names.has(key) || !["yandex", "ozon", "cdek"].includes(r.service)) throw new Error();
    names.add(key);
    return {service: r.service, city, cityCode: r.cityCode, points: r.points};
  });
}

function available(r: Region) {
  return Array.isArray(r.points) || (Number.isSafeInteger(r.cityCode) && Number(r.cityCode) > 0 &&
    ((r.service === "yandex" && process.env.YANDEX_DELIVERY_TOKEN) ||
     (r.service === "cdek" && process.env.CDEK_CLIENT_ID && process.env.CDEK_CLIENT_SECRET)));
}

async function pickup() {
  const { rows } = await pool.query("SELECT profile->>'address' AS address FROM seller_profile WHERE singleton");
  const source = new URL("../../client/src/pickup.json", import.meta.url);
  return field(rows[0]?.address ?? JSON.parse(await readFile(source, "utf8")).address, 400);
}

export async function deliveryOptions() {
  const address = await pickup();
  try {
    return {address, regions: regions().filter(available).map(({service, city}) => ({service, city}))};
  } catch {
    return {address, regions: [], error: true};
  }
}

async function request(url: string, init: RequestInit) {
  const response = await fetch(url, {...init, redirect: "error", signal: AbortSignal.timeout(7000)});
  if (!response.ok) throw new Error();
  return response.json();
}

async function carrierPoints(region: Region): Promise<Point[]> {
  if (region.points) return region.points;
  if (region.service === "yandex") {
    const result = await request("https://b2b-authproxy.taxi.yandex.net/api/b2b/platform/pickup-points/list", {
      method: "POST",
      headers: {Authorization: "Bearer " + process.env.YANDEX_DELIVERY_TOKEN, "Content-Type": "application/json"},
      body: JSON.stringify({geo_id: region.cityCode, type: "pickup_point", payment_method: "already_paid"})
    });
    type Station = {id: string; type: string; address: {full_address: string}};
    return result.points.filter((p: Station) => p.type === "pickup_point")
      .map((p: Station) => ({id: p.id, address: p.address.full_address}));
  }
  if (region.service !== "cdek") throw new Error();
  const auth = await request("https://api.cdek.ru/v2/oauth/token", {
    method: "POST", body: new URLSearchParams({
      grant_type: "client_credentials", client_id: process.env.CDEK_CLIENT_ID!,
      client_secret: process.env.CDEK_CLIENT_SECRET!
    })
  });
  if (!auth.access_token) throw new Error();
  const data = await request("https://api.cdek.ru/v2/deliverypoints?type=PVZ&city_code=" + region.cityCode,
    {headers: {Authorization: "Bearer " + auth.access_token}});
  type Office = {code: string; is_handout?: boolean; location: {city_code: number; address_full: string}};
  return data.filter((p: Office) => p.location.city_code === region.cityCode && p.is_handout !== false)
    .map((p: Office) => ({id: p.code, address: p.location.address_full}));
}

export async function points(service: unknown, city: unknown) {
  const region = regions().find(r => r.service === service && r.city === city);
  if (!region || !available(region)) throw new CheckoutError(400, "delivery");
  const rows = await carrierPoints(region);
  const seen = new Set<string>();
  return rows.map(p => {
    const id = field(p.id, 128), address = field(p.address, 600);
    if (!id || !address || seen.has(id)) throw new Error();
    seen.add(id);
    return {id, address};
  });
}

export async function resolveDelivery(input: Record<string, unknown>) {
  const {service, city, id} = input;
  if (service === "pickup" && !city && !id) {
    const address = await pickup();
    if (address && input.address === address) return {service, city: "", id: "", address, cost: 0};
  } else if (typeof service === "string" && typeof city === "string" && typeof id === "string") {
    const point = (await points(service, city)).find(p => p.id === id);
    if (point && input.address === point.address) return {service, city, ...point, cost: 50000};
  }
  throw new CheckoutError(409, "delivery");
}
