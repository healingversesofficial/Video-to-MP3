// Saves a finished file. On its own site the app uses a normal download; when
// it is opened as a Claude artifact, only that host's own save dialog works,
// and it accepts mp3, m4a and zip, so other formats are saved inside a zip.

import { makeZip } from './zip.js';

const HOST_FORMATS = /\.(mp3|m4a|zip)$/i;

export const inClaude = typeof window.claude?.use === 'function';
const host = inClaude ? window.claude.use('downloads') : null;

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Resolves to 'saved' or 'declined'; throws when saving is impossible here.
export async function saveFile(name, blob) {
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
  // Desktop browsers have a download folder; the share sheet is for phones.
  return !inClaude && matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });
}
