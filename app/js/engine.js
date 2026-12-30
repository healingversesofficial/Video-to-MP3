// Downloads the conversion engine once and runs one conversion at a time.

const base = new URL('../vendor/', import.meta.url);
let engine = null;

export class ConvertError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.code = code;
  }
}

// Keeps the engine for offline use. The page does this and not the service
// worker, because on a first visit the engine can start to download before the
// service worker is in charge. The name must match ENGINE_CACHE in sw.js.
async function keepForOffline(version, files) {
  if (!navigator.serviceWorker || !globalThis.caches || window.claude || window.AndroidApp) return;
  const scope = new URL('../', import.meta.url).href;
  const cache = await caches.open(`video-to-audio ${scope} engine-${version}`);
  for (const { url, blob } of files) {
    if (!(await cache.match(url))) await cache.put(url, new Response(blob, { headers: { 'content-type': blob.type } }));
  }
}

async function download(onProgress) {
  let manifest;
  let coreURL;
  let coreBlob;
  const parts = [];
  try {
    const fetchOk = async (name) => {
      const response = await fetch(new URL(name, base));
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return response;
    };
    manifest = await (await fetchOk('engine.json')).json();
    coreURL = new URL(manifest.core, base).href;
    coreBlob = new Blob([await (await fetchOk(manifest.core)).arrayBuffer()], { type: 'text/javascript' });
    let received = 0;
    for (const part of manifest.parts) {
      const reader = (await fetchOk(part)).body.getReader();
      const buffers = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffers.push(value);
        received += value.length;
        onProgress(Math.min(1, received / manifest.size));
      }
      parts.push({ url: new URL(part, base).href, blob: new Blob(buffers, { type: 'application/wasm' }) });
    }
    if (received !== manifest.size) throw new Error(`engine is ${received} bytes, expected ${manifest.size}`);
  } catch (error) {
    throw new ConvertError('engine-download', String(error));
  }
  let module;
  try {
    module = await WebAssembly.compile(await new Blob(parts.map((p) => p.blob)).arrayBuffer());
  } catch (error) {
    throw new ConvertError('old-browser', String(error));
  }
  keepForOffline(manifest.version, [{ url: coreURL, blob: coreBlob }, ...parts])
    .catch((error) => console.warn('the engine was not kept for offline use:', error));
  return { module, url: coreURL, blobURL: URL.createObjectURL(coreBlob) };
}

const listeners = new Set();

// Safe to call many times; a failed download is tried again on the next call.
export function loadEngine(onProgress = () => {}) {
  listeners.add(onProgress);
  engine ??= download((p) => listeners.forEach((fn) => fn(p))).catch((error) => {
    engine = null;
    throw error;
  });
  return engine.finally(() => listeners.delete(onProgress));
}

// `job` is { format, quality, start, end }. Aborting `signal` stops at once.
export async function convert(file, job, { mime, onProgress, onEngineProgress, signal }) {
  signal.throwIfAborted();
  const aborted = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  aborted.catch(() => {});
  const ready = await Promise.race([loadEngine((p) => { if (!signal.aborted) onEngineProgress(p); }), aborted]);
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  try {
    const result = new Promise((resolve, reject) => {
      worker.onerror = (event) => {
        event.preventDefault();
        reject(new ConvertError('failed', event.message));
      };
      worker.onmessage = ({ data }) => {
        if (data.type === 'progress') {
          const until = job.end ?? data.duration;
          const total = until === null ? 0 : Math.min(until, data.duration ?? until) - job.start;
          onProgress(total > 0 ? Math.min(1, data.time / total) : null);
        } else if (data.type === 'done') {
          resolve({ blob: new Blob(data.chunks, { type: mime }), duration: data.duration, incomplete: data.incomplete });
        } else {
          reject(new ConvertError(data.code, data.detail));
        }
      };
      worker.postMessage({ engine: ready, file, job });
    });
    return await Promise.race([result, aborted]);
  } finally {
    worker.terminate();
  }
}
