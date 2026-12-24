import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { cities } from "russia-cities-data";
import { pool } from "./storage.js";

type Service = "yandex" | "ozon" | "cdek";
type Point = { id: string; address: string; lat?: number; lon?: number; hours?: string; postcode?: string };
type Region = { service: Service; city: string; cityCode?: number; fias?: string; points?: Point[] };

// Keep ambiguous city names distinct in saved drafts, API requests and orders.
const names = new Set<string>();
const ambiguous = new Set<string>();
for (const {name} of cities) {
  if (names.has(name)) ambiguous.add(name);
  names.add(name);
}
const directory = new Map(cities.map(({name, region, guid}) =>
  [ambiguous.has(name) ? name + ", " + region.fullname : name, {guid, region: region.fullname}]));
const locations = Array.from(directory, ([city, {region}]) => ({city, region}));

function connected(service: Service) {
  if (service === "yandex") return !!process.env.YANDEX_DELIVERY_TOKEN?.trim();
  return service === "cdek" && !!process.env.CDEK_CLIENT_ID?.trim() && !!process.env.CDEK_CLIENT_SECRET?.trim();
}

export class CheckoutError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export function field(value: unknown, limit: number) {
  if (typeof value !== "string" || value.length > limit || value.includes("\0") || /[\uD800-\uDFFF]/u.test(value))
    throw new CheckoutError(400, "invalid");
  return value.trim();
}

// A vetted nationwide export can be much larger than an environment variable.
// Load once, so a change takes effect consistently on server restart.
function loadFile(): unknown {
  try {
    return JSON.parse(readFileSync(new URL("../../delivery-data/points.json", import.meta.url), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    console.error("Could not read delivery-data/points.json");
    return null;
  }
}
const fileData = loadFile();
let cached: {source: string; regions: Region[]} | undefined;

function regions(): Region[] {
  const source = process.env.DELIVERY_POINTS || "[]";
  if (cached?.source === source) return cached.regions;
  const data = JSON.parse(source);
  if (!Array.isArray(data) || !Array.isArray(fileData)) throw new Error();
  const names = new Set<string>();
  const entries = [...data, ...fileData].map(r => {
    const city = field(r.city, 120);
    const key = r.service + ":" + city;
    if (!city || names.has(key) || !["yandex", "ozon", "cdek"].includes(r.service)) throw new Error();
    names.add(key);
    return {service: r.service, city, cityCode: r.cityCode, points: r.points};
  });
  cached = {source, regions: entries};
  return entries;
}

function available(r: Region) {
  return Array.isArray(r.points) || (connected(r.service) &&
    (!!r.fias || (Number.isSafeInteger(r.cityCode) && Number(r.cityCode) > 0)));
}

async function pickup() {
  const { rows } = await pool.query("SELECT profile->>'address' AS address FROM seller_profile WHERE singleton");
  const source = new URL("../../client/src/pickup.json", import.meta.url);
  return field(rows[0]?.address ?? JSON.parse(await readFile(source, "utf8")).address, 400);
}

type Rates = Record<Service, number> & {freeFrom: number | null};

export async function deliveryRates(): Promise<Rates> {
  // An existing single price stays in effect until individual rates are saved.
  const {rows} = await pool.query<Rates>(`SELECT coalesce(yandex,cost) AS yandex,
    coalesce(cdek,cost) AS cdek, coalesce(ozon,cost) AS ozon, free_from AS "freeFrom"
    FROM shop_delivery WHERE singleton`);
  return rows[0] ?? {yandex: 50000, cdek: 50000, ozon: 50000, freeFrom: null};
}

export async function deliveryOptions() {
  const address = await pickup();
  const rates = await deliveryRates();
  const automatic = (["yandex", "cdek"] as const).filter(connected);
  try {
    return {address, rates, locations, automatic, regions: regions().filter(available).map(({service, city}) => ({service, city}))};
  } catch {
    return {address, rates, locations, automatic: [], regions: [], error: true};
  }
}

async function request(url: string, init: RequestInit) {
  const response = await fetch(url, {...init, redirect: "error", signal: init.signal ?? AbortSignal.timeout(7000)});
  if (!response.ok) throw new Error();
  return response.json();
}

type Time = {hours: number; minutes: number};
type Rule = {days?: number[]; time_from?: Time; time_to?: Time};
function hours(rules: Rule[] = []) {
  const clock = (v: Time) => [v.hours, v.minutes].map(n => String(n).padStart(2, "0")).join(":");
  const day = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  return rules.flatMap(({days, time_from, time_to}) => {
    if (!days?.length || !time_from || !time_to) return [];
    const contiguous = days.length > 1 && days.every((n, i) => n === days[0] + i);
    const label = contiguous ? day[days[0]] + "–" + day[days[days.length - 1]] : days.map(n => day[n]).join(", ");
    return [label + " " + clock(time_from) + "–" + clock(time_to)];
  }).join(" · ");
}

async function carrierPoints(region: Region): Promise<Point[]> {
  if (region.points) return region.points;
  if (region.service === "yandex") {
    const result = await request("https://b2b-authproxy.taxi.yandex.net/api/b2b/platform/pickup-points/list", {
      method: "POST",
      headers: {Authorization: "Bearer " + process.env.YANDEX_DELIVERY_TOKEN, "Content-Type": "application/json"},
      body: JSON.stringify({geo_id: region.cityCode, fias_guid: region.fias,
        type: "pickup_point", payment_method: "already_paid"})
    });
    type Station = {id: string; type: string; address: {full_address: string; fias_guid?: string; postal_code?: string};
      position?: {latitude: number; longitude: number}; schedule?: {restrictions?: Rule[]}};
    return result.points.filter((p: Station) => p.type === "pickup_point" &&
      (!region.fias || !p.address.fias_guid || p.address.fias_guid.toLowerCase() === region.fias))
      .map((p: Station) => ({id: p.id, address: p.address.full_address, postcode: p.address.postal_code,
        lat: p.position?.latitude, lon: p.position?.longitude, hours: hours(p.schedule?.restrictions)}));
  }
  if (region.service !== "cdek") throw new Error();
  const auth = await request("https://api.cdek.ru/v2/oauth/token", {
    method: "POST", body: new URLSearchParams({
      grant_type: "client_credentials", client_id: process.env.CDEK_CLIENT_ID!,
      client_secret: process.env.CDEK_CLIENT_SECRET!
    })
  });
  if (!auth.access_token) throw new Error();
  const filter = region.fias ? "fias_guid=" + region.fias : "city_code=" + region.cityCode;
  const data = await request("https://api.cdek.ru/v2/deliverypoints?type=PVZ&" + filter,
    {headers: {Authorization: "Bearer " + auth.access_token}});
  type Office = {code: string; is_handout?: boolean; work_time?: string; location: {
    city_code: number; fias_guid?: string; address_full: string; postal_code?: string; latitude?: number; longitude?: number}};
  return data.filter((p: Office) => p.is_handout !== false && (region.fias ?
    !p.location.fias_guid || p.location.fias_guid.toLowerCase() === region.fias : p.location.city_code === region.cityCode))
    .map((p: Office) => ({id: p.code, address: p.location.address_full, postcode: p.location.postal_code,
      lat: p.location.latitude, lon: p.location.longitude, hours: p.work_time}));
}

export async function points(service: unknown, city: unknown) {
  if (typeof city !== "string" || (service !== "yandex" && service !== "cdek" && service !== "ozon"))
    throw new CheckoutError(400, "delivery");
  const region = regions().find(r => r.service === service && r.city === city) ??
    {service, city, fias: directory.get(city)?.guid};
  if (!available(region)) throw new CheckoutError(400, "delivery");
  const rows = await carrierPoints(region);
  const seen = new Set<string>();
  return rows.map(p => {
    const id = field(p.id, 128), address = field(p.address, 600);
    if (!id || !address || seen.has(id)) throw new Error();
    seen.add(id);
    const result: Point = {id, address};
    if (typeof p.lat === "number" && typeof p.lon === "number" &&
        Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && (p.lat || p.lon)) {
      result.lat = p.lat;
      result.lon = p.lon;
    }
    if (typeof p.hours === "string" && p.hours.trim()) result.hours = p.hours.trim().slice(0, 500);
    if (typeof p.postcode === "string" && /^\d{6}$/.test(p.postcode)) result.postcode = p.postcode;
    return result;
  });
}

export async function suggestAddress(value: unknown) {
  const query = field(value, 300);
  if (query.length < 2) return [];
  const key = process.env.DADATA_API_KEY?.trim();
  if (key) {
    try {
      const {suggestions} = await request("https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address", {
        method: "POST", headers: {"Content-Type": "application/json", Accept: "application/json", Authorization: "Token " + key},
        body: JSON.stringify({query, count: 6, locations: [{country_iso_code: "RU"}], to_bound: {value: "house"}}),
        signal: AbortSignal.timeout(3000)
      });
      return suggestions.map((s: {value: string; data: {house?: string}}) =>
        ({address: field(s.value, 300), complete: !!s.data.house}));
    } catch { /* City suggestions and manual entry stay available. */ }
  }
  const term = query.toLowerCase().replaceAll("ё", "е");
  return locations.filter(l => l.city.toLowerCase().replaceAll("ё", "е").startsWith(term))
    .slice(0, 6).map(l => ({address: l.city, complete: false}));
}

export async function resolveDelivery(input: Record<string, unknown>, subtotal: number) {
  const {service, city, id} = input;
  if (service === "pickup" && !city && !id) {
    const address = await pickup();
    if (address && input.address === address) return {service, city: "", id: "", address, cost: 0};
  } else if (service === "ozon" || service === "cdek" || service === "yandex") {
    const rates = await deliveryRates();
    const cost = rates.freeFrom !== null && subtotal >= rates.freeFrom ? 0 : rates[service];
    if (!city && !id) {
      const address = field(input.address, 300);
      if (address.length >= 5 && /[а-яёa-z]/i.test(address) && /\d/.test(address))
        return {service, city: "", id: "", address, cost};
    } else if (typeof city === "string" && typeof id === "string") {
      const point = (await points(service, city)).find(p => p.id === id);
      if (point && input.address === point.address) return {service, city, id, address: point.address, cost};
    }
  }
  throw new CheckoutError(409, "delivery");
}
