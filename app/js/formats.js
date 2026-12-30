// Every output format the app offers, and the ffmpeg arguments that make it.
// `rates` are the real kbps behind the four quality steps; formats without
// `rates` are lossless, so quality does not apply to them.

export const QUALITIES = ['normal', 'good', 'high', 'best'];

// Fills late starts and gaps in the sound with silence, so that the result
// stays in step with the video and is as long as it should be.
const KEEP_TIMING = 'aresample=async=1:first_pts=0';

const STANDARD_RATES = [128, 192, 256, 320];

// Keeps mono as mono and mixes anything above stereo down to stereo: several
// encoders refuse 5.1 sound, and most phones cannot play it.
const STEREO = 'aformat=channel_layouts=stereo|mono';

export const FORMATS = {
  mp3: {
    label: 'MP3', ext: 'mp3', muxer: 'mp3', mime: 'audio/mpeg', hint: 'لە هەموو شوێنێک کار دەکات',
    rates: STANDARD_RATES, filter: STEREO,
    args: (kbps) => ['-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-id3v2_version', '3'],
  },
  m4a: {
    label: 'M4A', ext: 'm4a', muxer: 'ipod', mime: 'audio/mp4', hint: 'گونجاو بۆ ئایفۆن',
    rates: STANDARD_RATES, filter: STEREO,
    args: (kbps) => ['-c:a', 'aac', '-b:a', `${kbps}k`],
  },
  wav: {
    label: 'WAV', ext: 'wav', muxer: 'wav', mime: 'audio/wav', hint: 'بێ پەستاندن، بۆ مۆنتاژ',
    args: () => ['-c:a', 'pcm_s16le', '-rf64', 'auto'],
  },
  flac: {
    label: 'FLAC', ext: 'flac', muxer: 'flac', mime: 'audio/flac', hint: 'بێ لەدەستدانی کوالێتی',
    args: () => ['-c:a', 'flac', '-sample_fmt', 's16'],
  },
  ogg: {
    label: 'OGG', ext: 'ogg', muxer: 'ogg', mime: 'audio/ogg', hint: 'بۆ یاری و ئەندرۆید',
    // Vorbis refuses some bitrates for mono or low-rate sources, so each step is
    // a quality level instead; the kbps shown is its nominal stereo rate.
    rates: STANDARD_RATES, filter: STEREO,
    args: (kbps) => ['-c:a', 'libvorbis', '-q:a', String({ 128: 4, 192: 6, 256: 8, 320: 9 }[kbps])],
  },
  opus: {
    label: 'OPUS', ext: 'opus', muxer: 'opus', mime: 'audio/ogg', hint: 'قەبارەی زۆر بچووک',
    // 256 kbps is the most Opus accepts for mono.
    rates: [96, 128, 192, 256], filter: STEREO,
    args: (kbps) => ['-c:a', 'libopus', '-b:a', `${kbps}k`],
  },
  aac: {
    label: 'AAC', ext: 'aac', muxer: 'adts', mime: 'audio/aac', hint: 'سادە و خێرا',
    rates: STANDARD_RATES, filter: STEREO,
    args: (kbps) => ['-c:a', 'aac', '-b:a', `${kbps}k`],
  },
  wma: {
    label: 'WMA', ext: 'wma', muxer: 'asf', mime: 'audio/x-ms-wma', hint: 'بۆ ویندۆزی کۆن',
    // WMA stops at 48 kHz.
    rates: STANDARD_RATES,
    filter: `${STEREO}:sample_rates=48000|44100|32000|22050|16000|11025|8000`,
    args: (kbps) => ['-c:a', 'wmav2', '-b:a', `${kbps}k`],
  },
  aiff: {
    label: 'AIFF', ext: 'aiff', muxer: 'aiff', mime: 'audio/aiff', hint: 'بێ پەستاندن، بۆ ماک',
    // The sizes inside an AIFF file are 32-bit.
    maxBytes: 0xffffffff,
    args: () => ['-c:a', 'pcm_s16be'],
  },
  ac3: {
    label: 'AC3', ext: 'ac3', muxer: 'ac3', mime: 'audio/ac3', hint: 'بۆ سینەمای ماڵەوە',
    rates: [192, 256, 384, 448],
    args: (kbps) => ['-c:a', 'ac3', '-b:a', `${kbps}k`],
  },
};

export function kbpsFor(format, quality) {
  const rates = FORMATS[format].rates;
  return rates ? rates[QUALITIES.indexOf(quality)] : null;
}

export function buildArgs({ format, quality, start = 0, end = null, input, output }) {
  const f = FORMATS[format];
  return [
    '-hide_banner', '-stats', '-stats_period', '0.25',
    ...(start > 0 ? ['-ss', String(start)] : []),
    '-i', input,
    ...(end !== null ? ['-t', String(end - start)] : []),
    '-vn', '-sn', '-dn', '-map_chapters', '-1',
    // Phones write the place a video was filmed into it. Never pass that on.
    '-map_metadata', '-1',
    '-af', [KEEP_TIMING, f.filter].filter(Boolean).join(','),
    ...f.args(kbpsFor(format, quality)),
    '-f', f.muxer, output,
  ];
}

export function outputName(inputName, format) {
  const base = inputName.replace(/\.[^.\\/]{1,8}$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return `${base || 'audio'}.${FORMATS[format].ext}`;
}
