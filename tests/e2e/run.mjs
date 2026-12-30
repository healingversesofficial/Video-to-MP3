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
const lavfi = (s) => ['-f', 'lavfi', '-i', `testsrc=size=320x240:rate=10:duration=${s}`, '-f', 'lavfi', '-i', `sine=duration=${s}`];
const path = (name) => join(dir, name);
ff(...lavfi(20), '-c:v', 'libvpx', '-c:a', 'libopus', path('ئاهەنگی نەورۆز.webm'));
ff(...lavfi(8), '-c:v', 'libx264', '-c:a', 'aac', path('family trip.mp4'));
ff(...lavfi(3600), '-c:v', 'mpeg4', '-c:a', 'aac', '-t', '3600', '-r', '1', path('long.mp4'));
writeFileSync(path('broken.mp4'), Buffer.alloc(9000, 'nope '));

const server = await serve(0, '127.0.0.1');
const origin = `http://localhost:${server.address().port}/`;
// Chromium cannot open files with Kurdish names unless its locale is UTF-8.
const browser = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' } });

async function open(options = {}) {
  const context = await browser.newContext({ locale: 'ku', viewport: { width: 1200, height: 850 }, ...options });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(origin);
  return { context, page, problems };
}
const add = (page, ...names) => page.setInputFiles('#files', names.map(path));
const idle = (page) => page.waitForFunction(() => !document.querySelector('#formats').disabled, null, { timeout: 90_000 });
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

    await page.click('#convert');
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
    await page.click('#convert');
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
    await page.click('#convert');
    await page.waitForFunction(() => document.querySelector('progress').value > 0.02, null, { timeout: 60_000 });
    await shot(page, 'working');
    await page.click('#convert');
    await idle(page);
    assert.equal(await page.locator('.result').count(), 0);
    assert.equal(await page.locator('.note:visible').count(), 0);

    // Removing the running file moves on to the next one.
    await page.click('#convert');
    await page.waitForFunction(() => document.querySelector('progress').value > 0.02, null, { timeout: 60_000 });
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
    await page.click('#convert');
    await idle(page);
    assert.match(await page.locator('.note.bad').textContent(), /ئینتەرنێت/);
    await page.unroute('**/*.wasm');
    await page.click('#convert');
    await idle(page);
    assert.equal(await page.locator('.result').count(), 1);
    await context.close();
  },

  async 'phone and dark layouts fit'() {
    const { context, page } = await open({ viewport: { width: 360, height: 740 }, colorScheme: 'dark', hasTouch: true, isMobile: true });
    await shot(page, 'phone-start');
    await add(page, 'ئاهەنگی نەورۆز.webm');
    await page.click('#convert');
    await idle(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `page is ${overflow}px too wide`);
    await shot(page, 'phone-done', { fullPage: true });
    await context.close();
  },
};

let failed = 0;
await Promise.all(Object.entries(steps).map(async ([name, step]) => {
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
