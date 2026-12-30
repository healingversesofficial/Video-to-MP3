import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { FORMATS } from '../../app/js/formats.js';
import { makeZip } from '../../app/js/zip.js';
import { convert, dir, probe } from './engine.mjs';

test('trimming keeps only the chosen part', async () => {
  const { problem, bytes } = await convert('stereo.mp4', { format: 'mp3', quality: 'good', start: 1.5, end: 4 });
  assert.equal(problem, null);
  assert.ok(Math.abs((await probe(bytes, 'mp3')).seconds - 2.5) < 0.1);
});

test('the place a video was filmed never reaches the audio file', async () => {
  for (const format of Object.keys(FORMATS)) {
    const { problem, bytes } = await convert('located.mp4', { format, quality: 'good' });
    assert.equal(problem, null);
    assert.ok(!bytes.includes('36.19'), format);
  }
});

test('sound that starts late stays in step with the video', async () => {
  for (const format of ['mp3', 'wav']) {
    const { bytes, log } = await convert('late.mkv', { format, quality: 'good' });
    const { seconds } = await probe(bytes, format);
    assert.ok(Math.abs(seconds - 8) < 0.1, `${format}: ${seconds}s`);
    assert.ok(Math.abs(seconds - log.time) < 0.1);
  }
});

test('a cut-off video still converts, and is marked incomplete', async () => {
  const cut = await convert('cut.mkv', { format: 'mp3', quality: 'good' });
  assert.equal(cut.problem, null);
  assert.equal(cut.log.incomplete, true);
  assert.equal((await convert('whole.mkv', { format: 'mp3', quality: 'good' })).log.incomplete, false);
});

test('output past the limit of its format is refused', async () => {
  const job = { format: 'aiff', quality: 'good' };
  assert.equal((await convert('stereo.mp4', job, 100_000)).tooBig, true);
  assert.equal((await convert('stereo.mp4', job)).tooBig, false);
});

test('files that cannot be converted say why', async () => {
  const job = { format: 'mp3', quality: 'good' };
  assert.equal((await convert('silent.mp4', job)).problem, 'no-audio');
  assert.equal((await convert('junk.mp4', job)).problem, 'bad-file');
  for (const format of Object.keys(FORMATS)) {
    assert.equal((await convert('stereo.mp4', { format, quality: 'good', start: 60 })).problem, 'empty', format);
  }
});

test('zip opens in other programs, with Kurdish names intact', async () => {
  const zip = await makeZip([
    { name: 'گۆرانی.mp3', blob: new Blob(['one']) },
    { name: 'گۆرانی.mp3', blob: new Blob(['two two']) },
  ]);
  const file = join(dir, 'all.zip');
  await writeFile(file, Buffer.from(await zip.arrayBuffer()));
  const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps({n:z.read(n).decode() for n in z.namelist()}))', file], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), { 'گۆرانی.mp3': 'one', 'گۆرانی (2).mp3': 'two two' });
});
