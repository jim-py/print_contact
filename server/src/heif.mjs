// Decode HEVC outside the HTTP event loop. Each worker releases its WASM heap on exit.
import { parentPort, workerData } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import decode from "heic-decode";
import sharp from "sharp";

const images = await decode.all({ buffer: await readFile(workerData) });
try {
  const frame = images[0];
  if (!frame || frame.width * frame.height > 120_000_000) throw Error("Image dimensions");
  const { width, height, data } = await frame.decode();
  const view = await sharp(data, { raw: { width, height, channels: 4 } })
    .resize(2560, 2560, { fit: "inside", withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
  parentPort.postMessage(view);
} finally {
  images.dispose();
}
