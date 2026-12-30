// Drives the built app in a real browser: add, trim, convert, cancel, save,
// and convert again with no network. Needs ffmpeg, and Playwright with Chromium.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../../scripts/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const dir = mkdtempSync(join(tmpdir(), 'v2a-e2e-'));
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const lavfi = (s, rate = 10) => ['-f', 'lavfi', '-i', `testsrc=size=320x240:rate=${rate}:duration=${s}`, '-f', 'lavfi', '-i', `sine=duration=${s}`];
const path = (name) => join(dir, name);
ff(...lavfi(20), '-c:v', 'libvpx', '-c:a', 'libopus', path('ئاهەنگی نەورۆز.webm'));
ff(...lavfi(8), '-c:v', 'libx264', '-c:a', 'aac', path('family trip.mp4'));
ff(...lavfi(3600, 1), '-c:v', 'mpeg4', '-c:a', 'aac', path('long.mp4'));
writeFileSync(path('broken.mp4'), Buffer.alloc(9000, 'nope '));

const server = await serve(0, '127.0.0.1');
const origin = `http://localhost:${server.address().port}/`;
// Chromium cannot open files with Kurdish names unless its locale is UTF-8.
const browser = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' } });

async function open(options = {}) {
  const context = await browser.newContext({ locale: 'ku', viewport: { width: 1200, height: 850 }, ...options });
  const page = await context.newPage();
  page.on('dialog', (dialog) => dialog.accept());
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && process.env.DEBUG && console.log(m.text()));
  await page.goto(origin);
  return { context, page, problems };
}
const add = (page, ...names) => page.setInputFiles('#files', names.map(path));
const idle = (page) => page.waitForFunction(() => !document.querySelector('#formats').disabled, null, { timeout: 90_000 });
// The button ignores clicks for half a second after it changes, so wait that out.
const press = async (page) => { await page.waitForTimeout(600); await page.click('#convert'); };
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }));
const shot = (page, name, options) => shots && page.screenshot({ path: join(shots, `${name}.png`), ...options });
async function saved(page, locator) {
  const [download] = await Promise.all([page.waitForEvent('download'), locator.click()]);
  const file = path(`saved-${download.suggestedFilename()}`);
  await download.saveAs(file);
  return { name: download.suggestedFilename(), file };
}

const steps = {
  async 'convert, trim, save, offline'() {
    const { context, page, problems } = await open();
    await shot(page, 'start');
    await add(page, 'ئاهەنگی نەورۆز.webm', 'family trip.mp4', 'broken.mp4');
    const items = page.locator('.item');
    await page.waitForFunction(() => document.querySelector('.meta').textContent.includes('0:20'));

    await items.nth(0).locator('.start').fill('0:30');
    assert.match(await items.nth(0).locator('.note').textContent(), /0:20/);
    await items.nth(0).locator('.start').fill('٠:٠٥');
    await items.nth(0).locator('.end').fill('0:12');
    assert.ok(await items.nth(0).locator('.note').isHidden());

    await press(page);
    await idle(page);
    assert.equal(await page.locator('.result').count(), 2);
    assert.match(await items.nth(2).locator('.note.bad').textContent(), /ناخوێندرێتەوە/);
    const first = await saved(page, items.nth(0).locator('.save'));
    assert.equal(first.name, 'ئاهەنگی نەورۆز.mp3');
    assert.ok(Math.abs(seconds(first.file) - 7) < 0.1);
    await shot(page, 'done', { fullPage: true });

    const zip = await saved(page, page.locator('#save-all'));
    const names = JSON.parse(execFileSync('python3', ['-I', '-c', 'import sys,zipfile,json;print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', zip.file], { encoding: 'utf8' }));
    assert.deepEqual(names, ['ئاهەنگی نەورۆز.mp3', 'family trip.mp3']);

    // Offline, after a reload, in another format; the choice is remembered.
    await page.locator('#format-flac').check();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    server.closeAllConnections();
    await page.reload();
    assert.ok(await page.locator('#format-flac').isChecked());
    await add(page, 'family trip.mp4');
    await press(page);
    await idle(page);
    const flac = await saved(page, page.locator('.save'));
    assert.equal(flac.name, 'family trip.flac');
    assert.ok(Math.abs(seconds(flac.file) - 8) < 0.2);
    assert.deepEqual(problems, []);
    await context.close();
  },

  async 'stop, remove while working, then convert again'() {
    const { context, page, problems } = await open();
    await add(page, 'long.mp4', 'family trip.mp4');
    await press(page);
    await page.waitForFunction(() => document.querySelector('progress').value > 0.02, null, { timeout: 60_000 });
    await shot(page, 'working');
    // A double click must not start the run again.
    await page.dblclick('#convert');
    await idle(page);
    await page.waitForTimeout(600);
    assert.equal(await page.locator('.result').count(), 0);
    assert.equal(await page.locator('.note:visible').count(), 0);

    // Removing the running file moves on to the next one.
    await press(page);
    await page.waitForFunction(() => document.querySelector('progress').value > 0.02, null, { timeout: 60_000 });
    await add(page, 'broken.mp4');
    assert.match(await page.locator('.note:visible').last().textContent(), /دووبارە/);
    await page.locator('.remove').last().click();
    assert.match(await page.locator('#message').textContent(), /دەگۆڕدرێت/);
    await page.locator('.remove').first().click();
    await idle(page);
    assert.equal(await page.locator('.item').count(), 1);
    assert.equal(await page.locator('.result').count(), 1);
    // Nothing new to do until a setting changes.
    assert.ok(await page.locator('#convert').isDisabled());
    await page.locator('#quality-best').check();
    assert.ok(await page.locator('#convert').isEnabled());
    assert.deepEqual(problems, []);
    await context.close();
  },

  async 'failed engine download is explained and can be retried'() {
    const { context, page } = await open({ serviceWorkers: 'block' });
    await page.route('**/*.wasm', (route) => route.abort());
    await add(page, 'family trip.mp4');
    await press(page);
    await idle(page);
    assert.match(await page.locator('.note.bad').textContent(), /ئینتەرنێت/);
    assert.match(await page.locator('#message').textContent(), /ئینتەرنێت/);
    await page.unroute('**/*.wasm');
    await press(page);
    await idle(page);
    assert.equal(await page.locator('.result').count(), 1);
    await page.click('#clear');
    await add(page, 'broken.mp4');
    await press(page);
    await idle(page);
    assert.match(await page.locator('#message').textContent(), /1 فایل نەگۆڕدرا/);
    await context.close();
  },

  async 'engine that arrives before the service worker still works offline'() {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && process.env.DEBUG && console.log(m.text()));
    page.on('dialog', (dialog) => dialog.accept());
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await context.route('**/sw.js', async (route) => { await held; await route.continue(); });
    await page.goto(origin);
    await page.evaluate(() => caches.open('someone-else'));
    await add(page, 'family trip.mp4');
    await press(page);
    await idle(page);
    release();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(async () => (await caches.keys()).length === 3);
    await context.setOffline(true);
    await page.goto(`${origin}index.html`);
    await add(page, 'family trip.mp4');
    await press(page);
    await idle(page);
    assert.equal(await page.locator('.result').count(), 1);
    assert.ok(await page.evaluate(() => caches.has('someone-else')));
    await context.close();
  },

  async 'Android app saves and shares whole files'() {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    // Stands in for FileBridge.java and follows the same order of calls.
    await context.addInitScript(() => {
      const calls = window.calls = [];
      let parts;
      window.AndroidApp = {
        begin: (name, share) => {
          parts = [];
          calls.push({ name, share });
          setTimeout(() => window.onAndroidFile(window.decline ? 'declined' : 'ready'), 50);
        },
        write: (text) => { parts.push(atob(text)); return !window.full; },
        end: (complete) => { Object.assign(calls.at(-1), { complete, bytes: parts.join('').length }); return complete; },
        keepAwake: (on) => calls.push({ awake: on }),
      };
    });
    const page = await context.newPage();
    page.on('dialog', (dialog) => dialog.accept());
    await page.goto(origin);
    await page.locator('#format-wav').check();
    await add(page, 'ئاهەنگی نەورۆز.webm');
    await press(page);
    await idle(page);
    await page.click('.save');
    await page.click('.share');
    await page.waitForFunction(() => window.calls.filter((c) => c.complete).length === 2);
    const calls = await page.evaluate(() => window.calls);
    assert.deepEqual(calls.slice(0, 2), [{ awake: true }, { awake: false }]);
    // 20 s of 48 kHz 16-bit mono, plus the header.
    for (const call of calls.slice(2)) assert.ok(call.name === 'ئاهەنگی نەورۆز.wav' && Math.abs(call.bytes - 1_920_000) < 10_000, JSON.stringify(call));
    assert.deepEqual(calls.slice(2).map((c) => c.share), [false, true]);

    await page.evaluate(() => { window.full = true; });
    await page.click('.save');
    await page.waitForFunction(() => document.querySelector('#message').textContent.includes('نەکرا'));
    await page.evaluate(() => { window.decline = true; });
    await page.click('.save');
    await page.waitForFunction(() => document.querySelector('#message').textContent === '' && !document.querySelector('.save').disabled);
    await context.close();
  },

  async 'phone and dark layouts fit'() {
    const { context, page } = await open({ viewport: { width: 360, height: 740 }, colorScheme: 'dark', hasTouch: true, isMobile: true });
    await shot(page, 'phone-start');
    await add(page, 'ئاهەنگی نەورۆز.webm');
    await press(page);
    await idle(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `page is ${overflow}px too wide`);
    await shot(page, 'phone-done', { fullPage: true });
    await context.close();
  },
};

// `npm run test:e2e -- offline` runs only the steps with that word in the name.
const only = process.argv[2] ?? '';
let failed = 0;
await Promise.all(Object.entries(steps).filter(([name]) => name.includes(only)).map(async ([name, step]) => {
  try {
    await step();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAILED - ${name}\n${error.stack}`);
  }
}));
await browser.close();
server.close();
rmSync(dir, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
