import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg, { type PoolClient } from "pg";

export const pool = new pg.Pool({ connectionTimeoutMillis: 5000 });
pool.on("error", (error) => console.error("PostgreSQL connection error:", error));

type VisitFields = {
  ip?: unknown;
  path?: unknown;
  referrer?: unknown;
  userAgent?: unknown;
};

function text(value: unknown, limit: number) {
  if (typeof value !== "string") return null;
  return Buffer.from(value.replaceAll("\0", "").slice(0, limit), "utf8").toString("utf8");
}

function pageUrl(value: unknown, limit: number) {
  // Query strings and fragments can carry admin keys and gallery tokens.
  if (typeof value !== "string") return null;
  const path = value.split(/[?#]/, 1)[0];
  return text(path.replace(/^(https?:\/\/|\/\/)[^/]*@/i, "$1"), limit);
}

export function visitFields(input: VisitFields) {
  return {
    ip: text(input.ip, 100),
    path: pageUrl(input.path, 500),
    referrer: pageUrl(input.referrer, 1000),
    user_agent: text(input.userAgent, 1000)
  };
}

function parseVisit(line: string) {
  let entry: (VisitFields & { event?: unknown; timestamp?: unknown }) | null;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (entry?.event !== "visit" || typeof entry.timestamp !== "string") {
    return null;
  }
  const timestamp = new Date(entry.timestamp);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.getUTCFullYear() < 1 || timestamp.getUTCFullYear() > 9999) {
    return null;
  }
  return {
    ...visitFields(entry),
    visited_at: timestamp.toISOString(),
    legacy_key: createHash("sha256").update(line).digest("hex")
  };
}

async function importVisits(client: PoolClient, filename: string) {
  const log = await readFile(filename, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const lines = log.split(/\r?\n/);
  for (let offset = 0; offset < lines.length; offset += 500) {
    const batch = lines.slice(offset, offset + 500).map(parseVisit).filter((entry) => entry !== null);
    if (batch.length) {
      await client.query(
        `INSERT INTO visits (visited_at, ip, path, referrer, user_agent, legacy_key)
         SELECT visited_at, ip, path, referrer, user_agent, legacy_key
         FROM jsonb_to_recordset($1::jsonb) AS entry(
           visited_at timestamptz, ip text, path text, referrer text, user_agent text, legacy_key text
         ) ON CONFLICT (legacy_key) DO NOTHING`,
        [JSON.stringify(batch)]
      );
    }
  }
}

export async function initializeDatabase(legacyVisits: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('print_contact_init'))");
    await client.query(`
      CREATE TABLE IF NOT EXISTS shop_orders (
        id uuid PRIMARY KEY, number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
        owner_hash text NOT NULL UNIQUE, details jsonb NOT NULL,
        subtotal bigint NOT NULL, total bigint NOT NULL, currency text NOT NULL DEFAULT 'RUB',
        status text NOT NULL DEFAULT 'awaiting_payment',
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
      CREATE TABLE IF NOT EXISTS payment_attempts (
        id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES shop_orders(id),
        payment_id text UNIQUE, shop_id text NOT NULL, payload jsonb NOT NULL,
        status text NOT NULL DEFAULT 'creating',
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS test_mode boolean NOT NULL DEFAULT true;
      CREATE TABLE IF NOT EXISTS shop_discounts (
        code text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('percent','fixed')),
        amount integer NOT NULL CHECK (amount > 0 AND (kind <> 'percent' OR amount < 100)),
        starts date, ends date, created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (ends >= starts)
      );
      ALTER TABLE shop_discounts ADD COLUMN IF NOT EXISTS single_use boolean NOT NULL DEFAULT false;
      ALTER TABLE shop_discounts ADD COLUMN IF NOT EXISTS claim_key text NOT NULL DEFAULT gen_random_uuid()::text;
      CREATE UNIQUE INDEX IF NOT EXISTS discount_claim_key ON shop_discounts(claim_key);
      CREATE TABLE IF NOT EXISTS shop_delivery (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        cost integer NOT NULL CHECK (cost >= 0)
      );
      ALTER TABLE shop_delivery
        ADD COLUMN IF NOT EXISTS yandex integer CHECK (yandex >= 0),
        ADD COLUMN IF NOT EXISTS cdek integer CHECK (cdek >= 0),
        ADD COLUMN IF NOT EXISTS ozon integer CHECK (ozon >= 0),
        ADD COLUMN IF NOT EXISTS free_from integer CHECK (free_from > 0);
      ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS single_use_code text;
      -- A UUID (36 characters) cannot collide with a legacy code (32 at most).
      UPDATE shop_orders o SET single_use_code=d.claim_key FROM shop_discounts d
        WHERE o.single_use_code=d.code;
      CREATE UNIQUE INDEX IF NOT EXISTS one_order_per_discount ON shop_orders(single_use_code)
        WHERE single_use_code IS NOT NULL AND status <> 'canceled';
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_attempt ON payment_attempts(order_id)
        WHERE status <> 'canceled';
      CREATE INDEX IF NOT EXISTS order_attempts ON payment_attempts(order_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS seller_profile (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        profile jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ozon_products (
        id text PRIMARY KEY, data jsonb NOT NULL,
        active boolean NOT NULL DEFAULT true, hidden boolean NOT NULL DEFAULT false
      );
      ALTER TABLE ozon_products ADD COLUMN IF NOT EXISTS variant jsonb;
      ALTER TABLE ozon_products ADD COLUMN IF NOT EXISTS display_order integer;
      ALTER TABLE ozon_products ADD COLUMN IF NOT EXISTS comment_label text;
      CREATE TABLE IF NOT EXISTS ozon_images (
        hash text PRIMARY KEY, mime text NOT NULL, content bytea NOT NULL,
        used_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS ozon_runs (
        finished timestamptz NOT NULL DEFAULT now(), full_sync boolean NOT NULL,
        count integer, error text
      );
      CREATE TABLE IF NOT EXISTS visits (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        visited_at timestamptz NOT NULL DEFAULT now(),
        ip text,
        path text,
        referrer text,
        user_agent text,
        legacy_key text UNIQUE
      );
      CREATE INDEX IF NOT EXISTS visits_recent_idx ON visits (visited_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS photo_galleries (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        customer text NOT NULL,
        order_number text NOT NULL,
        token text UNIQUE,
        folder text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS photo_files (
        id uuid PRIMARY KEY,
        gallery_id bigint NOT NULL REFERENCES photo_galleries(id),
        name text NOT NULL,
        stored text NOT NULL,
        digest text NOT NULL,
        preview bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS gallery_duplicates ON photo_files(gallery_id,digest);
      ALTER TABLE photo_files ADD COLUMN IF NOT EXISTS bytes integer,
        ADD COLUMN IF NOT EXISTS browser_view bytea;
      CREATE TABLE IF NOT EXISTS promo_codes (
        code text PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE visits
        ADD COLUMN IF NOT EXISTS visit_key uuid UNIQUE,
        ADD COLUMN IF NOT EXISTS promo_code text REFERENCES promo_codes(code);
      CREATE TABLE IF NOT EXISTS promo_contact_clicks (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        visit_id bigint NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
        contact text NOT NULL,
        CONSTRAINT promo_contact_clicks_allowed_contact CHECK (contact IN ('phone', 'telegram', 'vk', 'max', 'ozon')),
        clicked_at timestamptz NOT NULL DEFAULT now()
      );
      DO $$
      BEGIN
        IF EXISTS (
          SELECT FROM pg_constraint
          WHERE conrelid = 'promo_contact_clicks'::regclass AND conname = 'promo_contact_clicks_contact_check'
        ) THEN
          ALTER TABLE promo_contact_clicks
            DROP CONSTRAINT promo_contact_clicks_contact_check,
            ADD CONSTRAINT promo_contact_clicks_allowed_contact CHECK (contact IN ('phone', 'telegram', 'vk', 'max', 'ozon'));
        END IF;
      END $$;
      ALTER TABLE promo_contact_clicks ADD COLUMN IF NOT EXISTS ozon_target text;
      CREATE INDEX IF NOT EXISTS promo_contact_clicks_visit_idx ON promo_contact_clicks (visit_id, contact);
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash text PRIMARY KEY,
        expires_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_account (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        username text NOT NULL,
        password_salt bytea NOT NULL CHECK (octet_length(password_salt) = 16),
        password_digest bytea NOT NULL CHECK (octet_length(password_digest) = 64)
      );
    `);
    await importVisits(client, legacyVisits);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
