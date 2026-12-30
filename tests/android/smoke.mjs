// Installs the release APK on a running emulator and uses it as a person would:
// pick a video, convert it, save it, share it. Needs adb, ffmpeg and an emulator
// image that allows inspecting WebViews (any "google_apis" or "default" image).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const APP = 'io.github.healingversesofficial.videotomp3';
const APK = 'android/app/build/outputs/apk/release/app-release.apk';
const NAME = 'گەشت';
// The whole name: the picker also has a preview button that mentions it.
const VIDEO = new RegExp(`^${NAME}(\\.mp4)?$`);

const run = (command, args, options) => execFileSync(command, args, { timeout: 120_000, maxBuffer: 64 << 20, ...options });
const adb = (...args) => run('adb', args, { encoding: 'utf8' }).trim();
const quietly = (action) => { try { return action(); } catch { return ''; } };

async function until(what, check, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
      last = undefined;
    } catch (error) { last = error; }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for: ${what}`, { cause: last });
}

let shots = 0;
const screenshot = (name) => writeFileSync(`phone-${++shots}-${name}.png`, run('adb', ['exec-out', 'screencap', '-p']));

/** Runs an expression in the app's page. */
async function inPage(expression) {
  const pid = adb('shell', 'pidof', APP);
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const pages = await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(10_000) })).json();
  const socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('the page did not answer')), 15_000).unref();
      socket.onerror = () => reject(new Error('could not reach the page'));
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }));
      socket.onmessage = ({ data }) => {
        const { result } = JSON.parse(data);
        if (result.exceptionDetails) reject(new Error(result.exceptionDetails.exception?.description ?? 'page error'));
        else resolve(result.result.value);
      };
    });
  } finally {
    socket.close();
  }
}

/** What is on the screen: every element's attributes, with its text and description. */
function elements() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  const xml = adb('exec-out', 'cat', '/sdcard/ui.xml');
  return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => ({
    node, label: [/ text="([^"]*)"/, / content-desc="([^"]*)"/].map((re) => node.match(re)?.[1] ?? ''),
  }));
}

/** Finds something on Android's own screens by its text or description. */
function find(pattern) {
  for (const { node, label } of elements()) {
    if (!label.some((text) => pattern.test(text)) || / enabled="false"/.test(node)) continue;
    const [left, top, right, bottom] = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
    return [(left + right) >> 1, (top + bottom) >> 1];
  }
  return null;
}
const tap = async (what, pattern) => {
  const [x, y] = await until(what, () => find(pattern));
  adb('shell', 'input', 'tap', String(x), String(y));
};
const foreground = () => adb('shell', 'dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity)[^\n]*/)?.[0] ?? '';
const open = () => adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`);
const ready = () => until('the page', () => inPage(`document.querySelectorAll('.option').length > 5 && typeof AndroidApp === 'object'`), 120);

async function main() {
  const sample = join(tmpdir(), 'sample.mp4');
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=20', '-f', 'lavfi', '-i', 'sine=duration=20',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', sample]);
  adb('install', '-r', APK);
  adb('shell', `rm -f /sdcard/Download/${NAME}*`);
  adb('push', sample, `/sdcard/Download/${NAME}.mp4`);
  adb('shell', `content call --uri content://media --method scan_volume --arg external_primary`);
  adb('logcat', '-c');

  open();
  await ready();
  console.log('ok - opens, WebView', await inPage(`navigator.userAgent.match(/Chrome.([0-9.]+)/)[1]`));
  screenshot('start');

  await inPage(`document.querySelector('#files').click()`);
  await until('the file picker', () => /documentsui/i.test(foreground()));
  if (!await until('the video in Recent', () => find(VIDEO), 15).catch(() => null)) {
    await tap('the list of places', /^Show roots$/);
    await tap('Downloads', /^Downloads$/);
  }
  screenshot('picker');
  await tap('the video', VIDEO);
  await until('the video in the list', () => inPage(`document.querySelectorAll('#items > li').length === 1`));
  await sleep(1000);
  await inPage(`document.querySelector('#convert').click()`);
  await until('the conversion', () => inPage(`!!document.querySelector('.save') && document.querySelector('#convert').dataset.running === 'false'`), 180);
  console.log('ok - picks and converts a video');
  screenshot('converted');

  await inPage(`document.querySelector('.save').click()`);
  await until('the save screen', () => /documentsui/i.test(foreground()));
  screenshot('save');
  await tap('Save', /^save$/i);
  const saved = join(tmpdir(), 'saved.mp3');
  const info = await until('the saved file', () => {
    adb('pull', `/sdcard/Download/${NAME}.mp3`, saved);
    return JSON.parse(run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', saved], { encoding: 'utf8' }));
  });
  assert.equal(info.streams[0].codec_name, 'mp3');
  assert.ok(Math.abs(info.format.duration - 20) < 0.5, `saved file lasts ${info.format.duration} s, not 20 s`);
  run('ffmpeg', ['-v', 'error', '-xerror', '-i', saved, '-f', 'null', '-']);
  console.log('ok - saves a whole MP3');

  await until('the app again', () => foreground().includes(APP));
  await until('the save to finish', () => inPage(`!document.querySelector('.save').disabled`));
  assert.equal(await inPage(`document.querySelector('#message').textContent`), '');
  await inPage(`document.querySelector('.share').click()`);
  await until('the share screen', () => /chooser|resolver/i.test(foreground()));
  await sleep(2000);
  screenshot('share');
  adb('shell', 'input', 'keyevent', 'BACK');
  await until('the app again', () => foreground().includes(APP));
  console.log('ok - opens the share screen');

  adb('shell', 'input', 'keyevent', 'BACK');
  await until('the app to leave', () => !foreground().includes(APP));
  open();
  await until('the app again', () => foreground().includes(APP));
  assert.ok(await inPage(`!!document.querySelector('.save')`), 'Back lost the finished file');
  console.log('ok - Back keeps finished files');

  // Changes that would restart an app that does not handle them.
  adb('shell', 'settings put secure font_weight_adjustment 300');
  adb('shell', 'cmd uimode night yes');
  await until('dark colours', () => inPage(`matchMedia('(prefers-color-scheme: dark)').matches`));
  await sleep(3000);
  assert.ok(await inPage(`!!document.querySelector('.save')`), 'a settings change lost the finished file');
  screenshot('dark');
  console.log('ok - settings changes keep finished files');

  // A save screen answered after the page that asked is gone.
  adb('shell', `rm -f /sdcard/Download/${NAME}.mp3`);
  await inPage(`document.querySelector('.save').click()`);
  await until('the save screen', () => /documentsui/i.test(foreground()));

  // What Android does to the page when memory runs out.
  const before = adb('shell', 'pidof', APP);
  adb('root');
  await until('adb as root', () => adb('shell', 'id', '-u') === '0');
  adb('shell', `kill -9 $(ps -A -o PID,NAME | grep webview:sandboxed | awk '{print $1}')`);
  await sleep(3000);
  await tap('Save', /^save$/i);
  await until('the app again', () => foreground().includes(APP));
  await until('a fresh page', () => inPage(`document.querySelectorAll('.option').length > 5 && !document.querySelector('.save')`), 90);
  assert.equal(adb('shell', 'pidof', APP), before, 'the app closed');
  await sleep(2000);
  assert.equal(adb('shell', `ls /sdcard/Download | grep -c '${NAME}.*mp3' || true`), '0', 'left an empty file behind');
  console.log('ok - survives losing its page process');
  screenshot('after-restart');
}

try {
  await main();
} catch (error) {
  console.error(error);
  quietly(() => screenshot('failed'));
  console.error(quietly(foreground));
  console.error('On the screen:', quietly(() => elements().map(({ label }) => label.filter(Boolean).join(' / ')).filter(Boolean).join('\n')));
  console.error(quietly(() => adb('logcat', '-d')).split('\n').filter((line) => /chromium|FATAL|AndroidRuntime: \s*(at|java|Caused)/.test(line)).slice(-30).join('\n'));
  process.exitCode = 1;
}
