import "dotenv/config";
import express from "express";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const port = Number(process.env.PORT ?? 3001);
const logIp = process.env.LOG_IP !== "false";
const trustProxy = process.env.TRUST_PROXY === "true";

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

function safeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  return value.slice(0, maxLength);
}

function safeContact(value: unknown): "phone" | "telegram" | "max" | null {
  if (value === "phone" || value === "telegram" || value === "max") {
    return value;
  }

  return null;
}

async function writeLog(entry: Record<string, unknown>) {
  await mkdir(logDir, { recursive: true });
  await appendFile(logFile, JSON.stringify(entry) + "\n", "utf8");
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

app.use(
  express.static(distDir, {
    etag: true,
    maxAge: "1h"
  })
);

app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
  console.log(`Activity log: ${logFile}`);
});
