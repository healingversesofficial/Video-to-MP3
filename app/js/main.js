import { FORMATS, QUALITIES, kbpsFor, outputName } from './formats.js';
import { parseTime, formatTime, formatSize } from './time.js';
import { loadEngine, convert } from './engine.js';
import { saveFile, saveAll, canShare, inClaude } from './save.js';

const QUALITY_NAMES = { normal: 'ئاسایی', good: 'باش', high: 'زۆر باش', best: 'بەرزترین' };

const ERRORS = {
  'no-audio': 'ئەم ڤیدیۆیە دەنگی تێدا نییە.',
  empty: 'لەو ماوەیەدا هیچ دەنگێک نییە. کاتی سەرەتا و کۆتایی بپشکنە.',
  'bad-file': 'ئەم فایلە ناخوێندرێتەوە. لەوانەیە تێکچووبێت یان ڤیدیۆ نەبێت.',
  unreadable: 'فایلەکە چیتر لەبەردەست نییە. لایببە و دووبارە هەڵیبژێرەوە.',
  memory: 'میمۆری ئامێرەکە بەشی ئەم فایلە ناکات. ماوەیەکی کورتتر دیاری بکە یان MP3 هەڵبژێرە.',
  'engine-download': 'بزوێنەری گۆڕین دانەبەزی. ئینتەرنێتەکەت بپشکنە و دووبارە هەوڵبدەرەوە.',
  'old-browser': 'ئەم وێبگەڕە زۆر کۆنە. وێبگەڕەکەت نوێ بکەرەوە و دووبارە هەوڵبدەرەوە.',
  failed: 'گۆڕینەکە سەرکەوتوو نەبوو. دووبارە هەوڵبدەرەوە.',
};
// These would fail the same way for every other file, so the run stops there.
const STOPS_RUN = new Set(['engine-download', 'old-browser']);

// Keeps "192 kbps" or "1:30 · 4 MB" in reading order inside Kurdish text.
const ltr = (text) => (text ? `\u2066${text}\u2069` : '');

const $ = (id) => document.getElementById(id);
const items = [];
let running = null; // while converting: { stopped }
let nextId = 1;

/* ---------- Settings, remembered between visits ---------- */

const settings = { format: 'mp3', quality: 'good' };
try {
  const saved = JSON.parse(localStorage.getItem('settings'));
  if (Object.hasOwn(FORMATS, saved?.format)) settings.format = saved.format;
  if (QUALITIES.includes(saved?.quality)) settings.quality = saved.quality;
} catch { /* first visit, or storage is blocked */ }

function radio(name, value, title, detail) {
  const label = document.createElement('label');
  label.className = 'option';
  const input = Object.assign(document.createElement('input'), { type: 'radio', name, value, id: `${name}-${value}` });
  input.checked = settings[name] === value;
  const face = document.createElement('span');
  const b = document.createElement('b');
  const small = document.createElement('small');
  b.textContent = title;
  small.textContent = detail;
  face.append(b, small);
  label.append(input, face);
  return label;
}

$('formats').querySelector('.format-grid').append(
  ...Object.entries(FORMATS).map(([key, f]) => radio('format', key, f.label, f.hint)),
);
$('qualities').querySelector('.quality-row').append(
  ...QUALITIES.map((q) => radio('quality', q, QUALITY_NAMES[q], '')),
);

$('settings').addEventListener('change', ({ target }) => {
  settings[target.name] = target.value;
  try { localStorage.setItem('settings', JSON.stringify(settings)); } catch { /* storage is blocked */ }
  setMessage('');
  render();
});
$('settings').addEventListener('submit', (event) => event.preventDefault());

/* ---------- Adding files ---------- */

function addFiles(files) {
  for (const file of files) {
    const item = { id: nextId++, file, duration: null, state: 'idle', progress: 0, error: null, results: [], abort: null };
    item.view = createView(item);
    items.push(item);
    $('items').append(item.view.root);
    readDuration(item);
  }
  if (!files.length) return;
  if (!running) setMessage(`${items.length} فایل هەڵبژێردراوە.`);
  render();
  // Start fetching the engine now, so it is ready by the time it is needed.
  // A failure here is reported when the person presses convert.
  loadEngine().catch(() => {});
}

// A quick look at the length through the browser itself. Formats it cannot
// open simply show no length.
function readDuration(item) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(item.file);
  const finish = () => {
    if (Number.isFinite(video.duration) && video.duration > 0) item.duration = video.duration;
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    renderItem(item);
  };
  video.preload = 'metadata';
  video.onloadedmetadata = finish;
  video.onerror = finish;
  video.src = url;
}

$('files').addEventListener('change', ({ target }) => {
  addFiles([...target.files]);
  target.value = '';
});

let dragDepth = 0;
const dragging = (event) => event.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (event) => {
  if (!dragging(event)) return;
  dragDepth++;
  $('drop').classList.add('over');
});
addEventListener('dragleave', (event) => {
  if (dragging(event) && --dragDepth <= 0) $('drop').classList.remove('over');
});
addEventListener('dragover', (event) => { if (dragging(event)) event.preventDefault(); });
addEventListener('drop', (event) => {
  if (!dragging(event)) return;
  event.preventDefault();
  dragDepth = 0;
  $('drop').classList.remove('over');
  addFiles([...event.dataTransfer.files]);
});

/* ---------- One file in the list ---------- */

function createView(item) {
  const root = $('item-template').content.firstElementChild.cloneNode(true);
  const q = (selector) => root.querySelector(selector);
  const view = {
    root, meta: q('.meta'), start: q('.start'), end: q('.end'),
    progress: q('progress'), note: q('.note'), results: q('.results'), remove: q('.remove'),
  };
  q('.name').textContent = item.file.name;
  view.start.id = `start-${item.id}`;
  view.end.id = `end-${item.id}`;
  view.remove.setAttribute('aria-label', `لابردنی ${item.file.name}`);
  view.remove.addEventListener('click', () => removeItem(item));
  for (const input of [view.start, view.end]) {
    input.addEventListener('input', () => {
      if (item.state === 'error') item.state = 'idle';
      render();
    });
  }
  return view;
}

function removeItem(item) {
  item.abort?.abort();
  item.results.forEach((r) => URL.revokeObjectURL(r.url));
  item.view.root.remove();
  items.splice(items.indexOf(item), 1);
  setMessage('');
  render();
}

function stopRun() {
  running.stopped = true;
  items.forEach((item) => item.abort?.abort());
}

$('clear').addEventListener('click', () => {
  if (running) stopRun();
  [...items].forEach(removeItem);
});

// The trim a person typed: { start, end } in seconds, or { problem, field }.
function readTrim(item) {
  const start = parseTime(item.view.start.value);
  const end = parseTime(item.view.end.value);
  const shape = 'کاتەکە بەم شێوەیە بنووسە: 1:30';
  if (Number.isNaN(start)) return { problem: shape, field: 'start' };
  if (Number.isNaN(end)) return { problem: shape, field: 'end' };
  if (item.duration !== null && start !== null && start >= item.duration) {
    return { problem: `درێژی ڤیدیۆکە تەنها ${formatTime(item.duration)}ە.`, field: 'start' };
  }
  if (end !== null && end <= (start ?? 0)) return { problem: 'کاتی کۆتایی دەبێت لە دوای کاتی سەرەتاوە بێت.', field: 'end' };
  return { start: start ?? 0, end };
}

function jobFor(item) {
  const trim = readTrim(item);
  if (trim.problem) return null;
  const { format, quality } = settings;
  const key = [format, kbpsFor(format, quality), trim.start, trim.end].join('|');
  return { format, quality, start: trim.start, end: trim.end, key };
}

const alreadyDone = (item, job) => item.results.some((r) => r.key === job.key);

/* ---------- Converting ---------- */

async function run() {
  const pending = items.filter((item) => {
    const job = jobFor(item);
    return job && !alreadyDone(item, job);
  });
  for (const item of pending) Object.assign(item, { state: 'waiting', progress: 0, error: null, job: jobFor(item) });

  const current = { stopped: false };
  running = current;
  setMessage('');
  render();
  const wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
  let converted = 0;
  let firstResult = null;
  let failed = 0;

  for (const [index, item] of pending.entries()) {
    const position = pending.length > 1 ? ` ${index + 1} لە ${pending.length}` : '';
    if (current.stopped) break;
    if (!items.includes(item)) continue;
    item.state = 'working';
    item.abort = new AbortController();
    const format = FORMATS[item.job.format];
    setMessage(`دەگۆڕدرێت${position}`);
    render();
    try {
      const { blob, duration } = await convert(item.file, item.job, {
        mime: format.mime,
        signal: item.abort.signal,
        onEngineProgress: (p) => setMessage(p < 1 ? `ئامادەکردنی بزوێنەر ${ltr(`${Math.floor(p * 100)}%`)}، تەنها بۆ جاری یەکەم` : `دەگۆڕدرێت${position}`),
        onProgress: (p) => {
          item.progress = p;
          renderItem(item);
          renderCassette();
        },
      });
      const row = addResult(item, blob, duration);
      firstResult ??= row;
      item.state = 'done';
      converted++;
    } catch (error) {
      if (item.abort.signal.aborted) {
        item.state = 'idle';
      } else {
        console.error(error);
        const code = Object.hasOwn(ERRORS, error.code) ? error.code : 'failed';
        item.state = 'error';
        item.error = ERRORS[code];
        failed++;
        if (STOPS_RUN.has(code)) {
          setMessage('');
          break;
        }
      }
    }
    item.abort = null;
    render();
  }

  for (const item of items) if (item.state === 'waiting') item.state = 'idle';
  wakeLock?.release().catch(() => {});
  running = null;
  if (current.stopped) setMessage('گۆڕینەکە ڕاگیرا.');
  else if (converted) setMessage(failed ? `${converted} فایل ئامادەیە، ${failed} فایل نەگۆڕدرا.` : `${converted} فایل ئامادەیە.`);
  render();
  // On a phone the finished file is below the settings; bring it into view.
  firstResult?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

$('convert').addEventListener('click', () => {
  if (running) stopRun();
  else run();
});

function addResult(item, blob, duration) {
  const { format, quality, key } = item.job;
  const { label, mime } = FORMATS[format];
  const name = outputName(item.file.name, format);
  const kbps = kbpsFor(format, quality);
  const url = URL.createObjectURL(blob);
  const result = { key, name, blob, url };
  item.results.push(result);

  const li = document.createElement('li');
  li.className = 'result';
  const about = document.createElement('span');
  about.className = 'about';
  about.textContent = [label, kbps && `${kbps} kbps`, formatTime(duration), formatSize(blob.size)].filter(Boolean).join(' · ');
  about.dir = 'ltr';
  li.append(about);

  if (document.createElement('audio').canPlayType(mime)) {
    const audio = Object.assign(document.createElement('audio'), { controls: true, preload: 'metadata', src: url });
    audio.setAttribute('aria-label', name);
    audio.onerror = () => audio.remove();
    li.append(audio);
  }

  const buttons = document.createElement('span');
  buttons.className = 'buttons';
  const file = new File([blob], name, { type: mime });
  if (canShare(file)) {
    const share = button('share', 'ناردن');
    share.addEventListener('click', () => navigator.share({ files: [file] }).catch((error) => {
      if (error.name !== 'AbortError') setMessage('ناردنەکە سەرکەوتوو نەبوو. پاشەکەوتی بکە.');
    }));
    buttons.append(share);
  }
  const save = button('save', 'پاشەکەوتکردن');
  save.addEventListener('click', () => withSaving(save, () => saveFile(name, blob)));
  buttons.append(save);
  li.append(buttons);
  item.view.results.append(li);
  return li;
}

function button(className, text) {
  return Object.assign(document.createElement('button'), { type: 'button', className, textContent: text });
}

async function withSaving(control, action) {
  control.disabled = true;
  try {
    await action();
  } catch (error) {
    console.error(error);
    setMessage(error instanceof RangeError
      ? 'فایلەکان پێکەوە زۆر گەورەن. یەک بە یەک پاشەکەوتیان بکە.'
      : 'لێرە پاشەکەوت نەکرا. دووبارە هەوڵبدەرەوە.');
  } finally {
    control.disabled = false;
  }
}

$('save-all').addEventListener('click', ({ currentTarget }) => {
  const files = items.flatMap((item) => item.results.map(({ name, blob }) => ({ name, blob })));
  withSaving(currentTarget, () => saveAll(files, 'audio.zip'));
});

/* ---------- Drawing ---------- */

function setMessage(text) {
  $('message').textContent = text;
}

function renderItem(item) {
  const { view } = item;
  const busy = item.state === 'working' || item.state === 'waiting';
  const trim = readTrim(item);

  view.meta.textContent = ltr([item.duration && formatTime(item.duration), formatSize(item.file.size)].filter(Boolean).join(' · '));
  view.start.disabled = view.end.disabled = busy;
  view.start.setAttribute('aria-invalid', String(trim.field === 'start'));
  view.end.setAttribute('aria-invalid', String(trim.field === 'end'));

  view.progress.hidden = item.state !== 'working';
  // Without a value the bar shows "busy": the length is not known.
  if (item.progress === null) view.progress.removeAttribute('value');
  else view.progress.value = item.progress;

  const bad = trim.problem ?? (item.state === 'error' ? item.error : null);
  const note = bad ?? (item.state === 'waiting' ? 'چاوەڕێی نۆرەیە' : '');
  view.note.textContent = note;
  view.note.hidden = !note;
  view.note.classList.toggle('bad', !!bad);
}

function renderCassette() {
  const item = items.find((i) => i.state === 'working');
  const finished = !running && items.length > 0 && items.every((i) => i.state === 'done');
  const progress = item ? item.progress ?? 0.5 : finished ? 1 : 0;
  $('tape-left').setAttribute('r', 74 - 40 * progress);
  $('tape-right').setAttribute('r', 34 + 40 * progress);
  $('tape-format').textContent = FORMATS[settings.format].label;
  $('tape-status').textContent = item ? (item.progress === null ? '' : `${Math.floor(item.progress * 100)}%`) : finished ? 'تەواو' : '';
  $('cassette').classList.toggle('running', !!item);
}

function render() {
  const { format } = settings;
  const { rates, label } = FORMATS[format];

  $('formats').disabled = $('qualities').disabled = !!running;
  $('qualities').querySelector('.quality-row').hidden = !rates;
  $('lossless-note').hidden = !!rates;
  for (const quality of QUALITIES) {
    $(`quality-${quality}`).nextElementSibling.querySelector('small').textContent = rates ? ltr(`${kbpsFor(format, quality)} kbps`) : '';
  }

  items.forEach(renderItem);
  $('queue').hidden = $('bar').hidden = items.length === 0;

  const pending = items.filter((item) => {
    const job = jobFor(item);
    return job && !alreadyDone(item, job);
  }).length;
  const convertButton = $('convert');
  convertButton.disabled = !running && pending === 0;
  convertButton.textContent = running ? 'ڕاگرتن' : `بیگۆڕە بۆ ${label}`;
  const results = items.reduce((sum, item) => sum + item.results.length, 0);
  $('save-all').hidden = !!running || results < 2;
  renderCassette();
}

addEventListener('beforeunload', (event) => { if (running) event.preventDefault(); });

render();

if (!inClaude && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('../sw.js', import.meta.url)).catch((error) => console.warn('offline use is unavailable:', error));
}
