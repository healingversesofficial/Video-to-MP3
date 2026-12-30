// Converts one file, then is thrown away. A fresh worker per file means a
// crash or a cancel can never damage the next conversion.

import createFFmpegCore from '../vendor/ffmpeg-core.js';
import { buildArgs } from './formats.js';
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

self.onmessage = async ({ data: { module, file, job } }) => {
  const log = new LogReader();
  try {
    useCompiledModule(module);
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
    const finish = mountOutput(core.FS, output);

    core.setLogger(({ message }) => log.push(message));
    core.setProgress(({ time }) => {
      self.postMessage({ type: 'progress', time: Math.max(0, time / 1e6), duration: log.duration });
    });

    const exitCode = core.exec(...buildArgs({ ...job, input, output }));
    const { chunks, size } = finish();
    const problem = readError ? 'unreadable' : log.problem(exitCode, size);
    if (problem) {
      self.postMessage({ type: 'error', code: problem, detail: log.tail });
    } else {
      self.postMessage({ type: 'done', chunks, duration: log.time }, chunks.map((c) => c.buffer));
    }
  } catch (error) {
    const memory = error instanceof RangeError || /memory|allocation/i.test(String(error));
    self.postMessage({ type: 'error', code: memory ? 'memory' : 'failed', detail: `${error}\n${log.tail}` });
  }
};
