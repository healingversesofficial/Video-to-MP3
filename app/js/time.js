const EASTERN_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;

// "90", "1:30", "1:02:03.5", also with Kurdish/Arabic digits.
// Returns seconds, null for an empty field, or NaN when it is not a time.
export function parseTime(text) {
  const s = text.trim().replace(EASTERN_DIGITS, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[٫,]/g, '.');
  if (!s) return null;
  const m = /^(?:(?:(\d+):)?(\d{1,3}):)?(\d+(?:\.\d+)?)$/.exec(s);
  if (!m) return NaN;
  const [, h, min, sec] = m;
  if (min !== undefined && Number(sec) >= 60) return NaN;
  if (h !== undefined && Number(min) >= 60) return NaN;
  return Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(sec);
}

export function formatTime(seconds) {
  const t = Math.round(seconds);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
