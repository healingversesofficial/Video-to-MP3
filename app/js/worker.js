// Converts one file, then is thrown away. A fresh worker per file means a
// crash or a cancel can never damage the next conversion.

import { FORMATS, buildArgs } from './formats.js';
import { mountInput, mountOutput } from './file-bridge.js';
import { LogReader } from './log.js';

// The core only knows how to download its own .wasm. The page has already
// downloaded and compiled it, so hand that over instead of fetching it again.
function useCompiledModule(module) {
  self.fetch = async () => new Response();
  WebAssembly.instantiateStreaming = async (_response, imports) => ({
    module,
    instance: await WebAssembly.instantiate(module, imports),
  });
}

// The page keeps the core script it downloaded together with the module, so an
// app update cannot pair one engine's script with another's module. Where blob
// scripts are not allowed, the same script is loaded from its address.
async function importCore({ blobURL, url }) {
  try {
    return (await import(blobURL)).default;
  } catch {
    return (await import(url)).default;
  }
}

self.onmessage = async ({ data: { engine, file, job } }) => {
  const log = new LogReader();
  try {
    const createFFmpegCore = await importCore(engine);
    useCompiledModule(engine.module);
    const core = await createFFmpegCore({ locateFile: (name) => name });

    const ext = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1] ?? 'bin';
    const input = `/input.${ext}`;
    const output = `/output`;
    const reader = new FileReaderSync();
    let readError = null;
    mountInput(core.FS, input, file.size, (start, end) => {
      try {
        return new Uint8Array(reader.readAsArrayBuffer(file.slice(start, end)));
      } catch (error) {
        readError = error;
        throw new core.FS.ErrnoError(29);
      }
    });
    const finish = mountOutput(core.FS, output, FORMATS[job.format].maxBytes);

    core.setLogger(({ message }) => log.push(message));
    core.setProgress(({ time }) => {
      self.postMessage({ type: 'progress', time: Math.max(0, time / 1e6), duration: log.duration });
    });

    const exitCode = core.exec(...buildArgs({ ...job, input, output }));
    const { chunks, size, tooBig } = finish();
    const problem = readError ? 'unreadable' : tooBig ? 'too-big' : log.problem(exitCode, size);
    if (problem) {
      self.postMessage({ type: 'error', code: problem, detail: log.tail });
    } else {
      self.postMessage({ type: 'done', chunks, duration: log.time, incomplete: log.incomplete }, chunks.map((c) => c.buffer));
    }
  } catch (error) {
    const memory = error instanceof RangeError || /memory|allocation/i.test(String(error));
    self.postMessage({ type: 'error', code: memory ? 'memory' : 'failed', detail: `${error}\n${log.tail}` });
  }
};
