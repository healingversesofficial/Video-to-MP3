// Downloads the conversion engine once and runs one conversion at a time.

const base = new URL('../vendor/', import.meta.url);
let compiled = null;

export class ConvertError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.code = code;
  }
}

async function download(onProgress) {
  let manifest;
  const buffers = [];
  try {
    const fetchOk = async (name) => {
      const response = await fetch(new URL(name, base));
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return response;
    };
    manifest = await (await fetchOk('engine.json')).json();
    let received = 0;
    for (const part of manifest.parts) {
      const reader = (await fetchOk(part)).body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffers.push(value);
        received += value.length;
        onProgress(Math.min(1, received / manifest.size));
      }
    }
    if (received !== manifest.size) throw new Error(`engine is ${received} bytes, expected ${manifest.size}`);
  } catch (error) {
    throw new ConvertError('engine-download', String(error));
  }
  try {
    return await WebAssembly.compile(await new Blob(buffers).arrayBuffer());
  } catch (error) {
    throw new ConvertError('old-browser', String(error));
  }
}

const listeners = new Set();

// Safe to call many times; a failed download is tried again on the next call.
export function loadEngine(onProgress = () => {}) {
  listeners.add(onProgress);
  compiled ??= download((p) => listeners.forEach((fn) => fn(p))).catch((error) => {
    compiled = null;
    throw error;
  });
  return compiled.finally(() => listeners.delete(onProgress));
}

// `job` is { format, quality, start, end }. Aborting `signal` stops at once.
export async function convert(file, job, { mime, onProgress, onEngineProgress, signal }) {
  signal.throwIfAborted();
  const aborted = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  aborted.catch(() => {});
  const module = await Promise.race([loadEngine((p) => { if (!signal.aborted) onEngineProgress(p); }), aborted]);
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
          resolve({ blob: new Blob(data.chunks, { type: mime }), duration: data.duration });
        } else {
          reject(new ConvertError(data.code, data.detail));
        }
      };
      worker.postMessage({ module, file, job });
    });
    return await Promise.race([result, aborted]);
  } finally {
    worker.terminate();
  }
}
