// Limit bursts when a whole screen of thumbnails becomes visible at once.
const waiting: Array<() => void> = [];
let active = 0;

export async function thumbnail<T>(signal: AbortSignal, read: () => Promise<T>) {
  if (active >= 3) await new Promise<void>(resolve => waiting.push(resolve));
  else active++;
  try {
    signal.throwIfAborted();
    return await read();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export async function readGallery(url: string, headers: Headers, signal?: AbortSignal | null) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await fetch(url, { headers, signal });
      if (attempt === 3 || ![502, 503, 504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (signal?.aborted || attempt === 3 || !(error instanceof TypeError)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt + Math.random() * 150));
  }
}
