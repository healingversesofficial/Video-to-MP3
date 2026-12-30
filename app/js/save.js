// Saves and shares finished files in each place the app can run:
// - its own website: a normal download and the browser's share sheet;
// - the Android app: Android's save and share screens, through FileBridge.java;
// - a Claude artifact: that host's save dialog, which accepts only mp3, m4a and
//   zip, so other formats are saved inside a zip.

import { makeZip } from './zip.js';

const HOST_FORMATS = /\.(mp3|m4a|zip)$/i;

export const inClaude = typeof window.claude?.use === 'function';
export const android = window.AndroidApp ?? null;
const host = inClaude ? window.claude.use('downloads') : null;

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function sendToAndroid(name, blob, share) {
  const answer = new Promise((resolve) => { window.onAndroidFile = resolve; });
  android.begin(name, share);
  const state = await answer;
  if (state === 'declined') return 'declined';
  if (state !== 'ready') throw new Error('Android could not open the file');
  // A multiple of 3 bytes, so that no part ends in padding.
  const STEP = 3 * 256 * 1024;
  let complete = false;
  try {
    let at = 0;
    while (at < blob.size && android.write(await toBase64(blob.slice(at, at + STEP)))) at += STEP;
    complete = at >= blob.size;
  } finally {
    complete = android.end(complete) && complete;
  }
  if (!complete) throw new Error('Android could not write the file');
  return 'saved';
}

// Android handles one file at a time, so a second press waits for the first.
let androidQueue = Promise.resolve();
function withAndroid(name, blob, share) {
  const result = androidQueue.then(() => sendToAndroid(name, blob, share));
  androidQueue = result.catch(() => {});
  return result;
}

// Resolves to 'saved' or 'declined'; throws when saving is impossible here.
export async function saveFile(name, blob) {
  if (android) return withAndroid(name, blob, false);
  if (!inClaude) {
    download(name, blob);
    return 'saved';
  }
  const downloads = await host;
  if (!downloads) throw Object.assign(new Error('saving is unavailable in this view'), { code: 'unavailable' });
  let filename = name;
  let data = blob;
  if (!HOST_FORMATS.test(name)) {
    data = await makeZip([{ name, blob }]);
    filename = `${name}.zip`;
  }
  try {
    await downloads.save({ filename, data });
    return 'saved';
  } catch (error) {
    if (error?.code === 'declined') return 'declined';
    throw error;
  }
}

export async function saveAll(files, zipName) {
  return saveFile(zipName, await makeZip(files));
}

export function canShare(file) {
  if (android) return true;
  // Desktop browsers have a download folder; the share sheet is for phones.
  return !inClaude && matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });
}

// Resolves to 'saved' once the file is handed over, or 'declined'.
export async function shareFile(file) {
  if (android) return withAndroid(file.name, file, true);
  try {
    await navigator.share({ files: [file] });
    return 'saved';
  } catch (error) {
    if (error.name === 'AbortError') return 'declined';
    throw error;
  }
}
