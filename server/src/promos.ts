import { randomBytes } from "node:crypto";
import { Router } from "express";
import QRCode from "qrcode";
import { pool } from "./storage.js";

type Promo = { code: string; createdAt: Date };
const site = "https://productivumtesting.ru";

export function promoCode(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{20}$/.test(value) ? value : null;
}

function promoLink(code: string) {
  return `${site}?promo=${code}`;
}

export const promos = Router();

promos.get("/", async (_req, res, next) => {
  try {
    const { rows } = await pool.query<Promo>(
      'SELECT code, created_at AS "createdAt" FROM promo_codes ORDER BY created_at DESC, code DESC'
    );
    res.json(rows.map((promo) => ({ ...promo, url: promoLink(promo.code) })));
  } catch (error) {
    next(error);
  }
});

promos.post("/", async (_req, res, next) => {
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = randomBytes(15).toString("base64url");
      const { rows: [promo] } = await pool.query<Promo>(
        `INSERT INTO promo_codes (code) VALUES ($1) ON CONFLICT DO NOTHING
         RETURNING code, created_at AS "createdAt"`,
        [code]
      );
      if (promo) {
        res.status(201).json({ ...promo, url: promoLink(promo.code) });
        return;
      }
    }
    throw new Error("Could not allocate a unique promo code");
  } catch (error) {
    next(error);
  }
});

promos.get("/:code/qr", async (req, res, next) => {
  const code = promoCode(req.params.code);
  if (!code) {
    res.sendStatus(404);
    return;
  }
  try {
    const { rowCount } = await pool.query("SELECT 1 FROM promo_codes WHERE code = $1", [code]);
    if (!rowCount) {
      res.sendStatus(404);
      return;
    }
    const png = await QRCode.toBuffer(promoLink(code), { scale: 16, margin: 4, errorCorrectionLevel: "M" });
    res.type("png").send(png);
  } catch (error) {
    next(error);
  }
});
