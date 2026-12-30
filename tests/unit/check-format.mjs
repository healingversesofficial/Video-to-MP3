import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORMATS, QUALITIES } from '../../app/js/formats.js';
import { convert, probe } from './engine.mjs';

const CODECS = { mp3: 'mp3', m4a: 'aac', wav: 'pcm_s16le', flac: 'flac', ogg: 'vorbis', opus: 'opus', aac: 'aac', wma: 'wmav2', aiff: 'pcm_s16be', ac3: 'ac3' };

export function checkFormat(format) {
  test(`${format}: every source and quality gives a playable file`, async () => {
    const cases = [
      ...QUALITIES.map((quality) => ['stereo.mp4', quality, 6]),
      ...['surround.mkv', 'lowrate-mono.avi', 'hires.mkv', 'phone.3gp', 'web.webm'].flatMap((name) => [[name, 'normal', 3], [name, 'best', 3]]),
    ];
    for (const [name, quality, length] of cases) {
      const { problem, bytes, log } = await convert(name, { format, quality });
      assert.equal(problem, null, `${name} ${quality}\n${log.tail}`);
      const out = await probe(bytes, FORMATS[format].ext);
      assert.equal(out.codec_name, CODECS[format]);
      assert.ok(Math.abs(out.seconds - length) < 0.35, `${name} ${quality}: ${out.seconds}s, expected ${length}s`);
      if (name === 'lowrate-mono.avi') assert.equal(out.channels, 1);
    }
  });
}
