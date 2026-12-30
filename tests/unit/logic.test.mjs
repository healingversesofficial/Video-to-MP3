import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORMATS, QUALITIES, buildArgs, kbpsFor, outputName } from '../../app/js/formats.js';
import { formatSize, formatTime, parseTime } from '../../app/js/time.js';
import { LogReader } from '../../app/js/log.js';
import { makeZip, uniqueNames } from '../../app/js/zip.js';

test('parseTime reads the ways people write a time', () => {
  assert.equal(parseTime(''), null);
  assert.equal(parseTime('  '), null);
  assert.equal(parseTime('0'), 0);
  assert.equal(parseTime('90'), 90);
  assert.equal(parseTime('1:30'), 90);
  assert.equal(parseTime('1:02:03.5'), 3723.5);
  assert.equal(parseTime('90:00'), 5400);
  assert.equal(parseTime('١:٣٠'), 90);
  assert.equal(parseTime('۱:۳۰'), 90);
  for (const bad of ['abc', '1:', ':30', '1:75', '1:75:00', '-5', '1:2:3:4']) assert.ok(Number.isNaN(parseTime(bad)), bad);
});

test('times and sizes are written for people', () => {
  assert.equal(formatTime(5), '0:05');
  assert.equal(formatTime(59.7), '1:00');
  assert.equal(formatTime(3723), '1:02:03');
  assert.equal(formatSize(10), '1 KB');
  assert.equal(formatSize(1.5 * 1024 ** 2), '1.5 MB');
  assert.equal(formatSize(2 * 1024 ** 3), '2.00 GB');
});

test('output names keep the title and are safe to save', () => {
  assert.equal(outputName('گۆرانی کوردی.mp4', 'mp3'), 'گۆرانی کوردی.mp3');
  assert.equal(outputName('a.b.c.mkv', 'wav'), 'a.b.c.wav');
  assert.equal(outputName('no extension', 'flac'), 'no extension.flac');
  assert.equal(outputName('a/b:c?.mp4', 'mp3'), 'a_b_c_.mp3');
  assert.equal(outputName('.mp4', 'mp3'), 'audio.mp3');
});

test('every lossy format has a rate for every quality', () => {
  for (const [key, f] of Object.entries(FORMATS)) {
    for (const q of QUALITIES) {
      if (f.rates) assert.ok(kbpsFor(key, q) > 0);
      else assert.equal(kbpsFor(key, q), null);
      assert.ok(!f.args(kbpsFor(key, q)).join(' ').includes('undefined'));
    }
  }
});

test('trim becomes a seek plus a length', () => {
  const args = buildArgs({ format: 'mp3', quality: 'best', start: 10, end: 25, input: 'i', output: 'o' });
  assert.equal(args[args.indexOf('-ss') + 1], '10');
  assert.equal(args[args.indexOf('-t') + 1], '15');
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
  const whole = buildArgs({ format: 'mp3', quality: 'best', input: 'i', output: 'o' });
  assert.ok(!whole.includes('-ss') && !whole.includes('-t'));
});

test('LogReader reads lengths and explains failures', () => {
  const log = new LogReader();
  log.push('  Duration: 00:01:40.50, start: 0.000000, bitrate: 1 kb/s');
  assert.equal(log.duration, 100.5);
  log.push('size=N/A time=N/A bitrate=N/A');
  assert.equal(log.time, 0);
  log.push('size=  10KiB time=00:00:50.25 bitrate= 1kbits/s speed=9x');
  assert.equal(log.time, 50.25);
  assert.equal(log.problem(0, 100), null);
  assert.equal(log.problem(1, 100), 'failed');
  assert.equal(log.problem(0, 0), 'empty');
});

test('zip names never collide', () => {
  assert.deepEqual(uniqueNames(['a.mp3', 'A.mp3', 'a.mp3', 'b.mp3']), ['a.mp3', 'A (2).mp3', 'a (3).mp3', 'b.mp3']);
});

test('zip is refused before it outgrows the format', async () => {
  await assert.rejects(makeZip([{ name: 'a.wav', blob: { size: 5e9 } }]), RangeError);
});
