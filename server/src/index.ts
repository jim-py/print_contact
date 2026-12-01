import "dotenv/config";
import express from "express";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const port = Number(process.env.PORT ?? 3001);
const host = process.env.PRINT_CONTACT_HOST;
const logIp = process.env.LOG_IP !== "false";
const trustProxy = process.env.TRUST_PROXY === "true";
// Temporary fallback for testing statistics in production.
const activityPassword = process.env.ACTIVITY_PASSWORD ?? "2002";

if (trustProxy) {
  app.set("trust proxy", 1);
}

app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "..");
const logDir = path.join(projectRoot, "logs");
const logFile = path.join(logDir, "visits.log");
const distDir = path.join(projectRoot, "dist");

type CommonBody = {
  path?: unknown;
  referrer?: unknown;
};

type ContactClickBody = CommonBody & {
  contact?: unknown;
  target?: unknown;
};

type Contact = "phone" | "telegram" | "vk" | "max";

type Activity = {
  ip: string | null;
  timestamp: string;
  contact: Contact | null;
};

function safeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  return value.slice(0, maxLength);
}

function safeContact(value: unknown): Contact | null {
  if (value === "phone" || value === "telegram" || value === "vk" || value === "max") {
    return value;
  }

  return null;
}

async function writeLog(entry: Record<string, unknown>) {
  await mkdir(logDir, { recursive: true });
  await appendFile(logFile, JSON.stringify(entry) + "\n", "utf8");
}

async function readActivity() {
  const contents = await readFile(logFile, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const activity: Activity[] = [];

  for (const line of contents.split("\n")) {
    if (!line.trim()) continue;

    let entry: { event?: unknown; timestamp?: unknown; ip?: unknown; contact?: unknown } | null;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const contact = entry?.event === "contact_click" ? safeContact(entry.contact) : null;
    if (entry?.event !== "visit" && !contact) continue;
    if (typeof entry?.timestamp !== "string") continue;

    const timestamp = new Date(entry.timestamp);
    if (!Number.isFinite(timestamp.getTime())) continue;

    activity.push({ ip: safeText(entry.ip, 100), timestamp: timestamp.toISOString(), contact });
  }

  return activity.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function requestMeta(req: express.Request) {
  return {
    timestamp: new Date().toISOString(),
    ip: logIp ? req.ip : undefined,
    userAgent: safeText(req.get("user-agent"), 1000)
  };
}

app.post("/visit", async (req, res) => {
  const body = (req.body ?? {}) as CommonBody;

  const entry = {
    event: "visit",
    ...requestMeta(req),
    path: safeText(body.path, 500),
    referrer: safeText(body.referrer, 1000)
  };

  try {
    await writeLog(entry);
    res.status(204).end();
  } catch (error) {
    console.error("Could not write visit log:", error);
    res.status(500).json({ ok: false });
  }
});

app.post("/contact-click", async (req, res) => {
  const body = (req.body ?? {}) as ContactClickBody;
  const contact = safeContact(body.contact);

  if (!contact) {
    res.status(400).json({ ok: false, error: "Invalid contact" });
    return;
  }

  const entry = {
    event: "contact_click",
    contact,
    ...requestMeta(req),
    path: safeText(body.path, 500),
    referrer: safeText(body.referrer, 1000),
    target: safeText(body.target, 1000)
  };

  try {
    await writeLog(entry);
    res.status(204).end();
  } catch (error) {
    console.error("Could not write contact click log:", error);
    res.status(500).json({ ok: false });
  }
});

app.post("/activity", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!activityPassword) {
    res.status(503).json({ ok: false });
    return;
  }
  if (req.body?.password !== activityPassword) {
    res.status(401).json({ ok: false });
    return;
  }

  try {
    res.json(await readActivity());
  } catch (error) {
    console.error("Could not read activity log:", error);
    res.status(500).json({ ok: false });
  }
});

app.use(
  express.static(distDir, {
    etag: true,
    maxAge: "1h"
  })
);

app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen({ port, host }, () => {
  console.log(`Server running at http://${host ?? "localhost"}:${port}`);
  console.log(`Activity log: ${logFile}`);
});
