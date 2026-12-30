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
