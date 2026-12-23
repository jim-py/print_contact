import type { Express, RequestHandler } from "express";
import { pool } from "./storage.js";

function field(value: unknown, max: number) {
  if (typeof value !== "string" || value.length > max || value.includes("\0")) return "";
  return value.trim();
}

export function sellerProfile(input: Record<string, unknown>) {
  const name = field(input.name, 160);
  const inn = field(input.inn, 12);
  const address = field(input.address, 400);
  const email = field(input.email, 254);
  const ordering = field(input.ordering, 700);
  const delivery = field(input.delivery, 1200);
  if (!name || !/^\d{12}$/.test(inn) || !address || !/^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(email)
    || !ordering || !delivery) return null;
  return { name, inn, address, email, ordering, delivery };
}

export function installSeller(app: Express, prepare: () => Promise<void>, auth: RequestHandler) {
  app.get("/seller", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await prepare();
      const {rows} = await pool.query("SELECT profile FROM seller_profile WHERE singleton");
      res.json(rows[0]?.profile ?? null);
    } catch {
      res.sendStatus(503);
    }
  });

  app.put("/admin/seller", auth, async (req, res) => {
    const profile = sellerProfile(req.body ?? {});
    if (!profile) return void res.sendStatus(400);
    try {
      await pool.query(`INSERT INTO seller_profile (profile) VALUES ($1)
        ON CONFLICT (singleton) DO UPDATE SET profile = excluded.profile`, [profile]);
      res.json(profile);
    } catch {
      res.sendStatus(503);
    }
  });
}
