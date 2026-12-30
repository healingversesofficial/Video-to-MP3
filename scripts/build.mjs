// Copies the app into dist/, adds the engine and fonts from node_modules, and
// fills in the offline file list. The .wasm is cut into parts because some
// static hosts refuse files over 25 MB.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const modules = join(root, 'node_modules');
const core = join(modules, '@ffmpeg/core/dist/esm');
const PART = 16 * 1024 * 1024;

const hash = (...buffers) => buffers.reduce((h, b) => h.update(b), createHash('sha256')).digest('hex').slice(0, 12);

await rm(dist, { recursive: true, force: true });
await cp(join(root, 'app'), dist, { recursive: true });
await mkdir(join(dist, 'fonts'));
await mkdir(join(dist, 'vendor'));

for (const family of ['kufi', 'sans']) {
  for (const subset of ['arabic', 'latin']) {
    const pkg = `noto-${family}-arabic`;
    await cp(join(modules, `@fontsource-variable/${pkg}/files/${pkg}-${subset}-wght-normal.woff2`), join(dist, `fonts/${family}-${subset}.woff2`));
  }
}

const coreJs = await readFile(join(core, 'ffmpeg-core.js'));
const wasm = await readFile(join(core, 'ffmpeg-core.wasm'));
const engineVersion = hash(coreJs, wasm);
const coreName = `ffmpeg-core-${engineVersion}.js`;
await writeFile(join(dist, 'vendor', coreName), coreJs);
const parts = [];
for (let at = 0; at < wasm.length; at += PART) {
  const name = `ffmpeg-core-${engineVersion}.${parts.length}.wasm`;
  await writeFile(join(dist, 'vendor', name), wasm.subarray(at, at + PART));
  parts.push(name);
}
await writeFile(join(dist, 'vendor/engine.json'), JSON.stringify({ version: engineVersion, core: coreName, size: wasm.length, parts }));

// Stored for offline use at once. The engine is stored after its first use, and
// './' already covers index.html.
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => relative(dist, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .filter((name) => !['sw.js', 'index.html', `vendor/${coreName}`].includes(name) && !name.endsWith('.wasm'))
  .sort();
const sw = await readFile(join(dist, 'sw.js'), 'utf8');
const version = hash(sw, await readFile(join(dist, 'index.html')), ...(await Promise.all(files.map((name) => readFile(join(dist, name))))));
await writeFile(join(dist, 'sw.js'), sw
  .replace('__VERSION__', version)
  .replace('__ENGINE_VERSION__', engineVersion)
  .replace('__FILES__', JSON.stringify(['./', ...files])));

console.log(`dist/ ready: version ${version}`);
