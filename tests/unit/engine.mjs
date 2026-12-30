// Runs the real engine, through the same file bridge the app uses.
// Needs ffmpeg and ffprobe installed to make the samples and check the results.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import createFFmpegCore from '@ffmpeg/core';
import { FORMATS, buildArgs } from '../../app/js/formats.js';
import { mountInput, mountOutput } from '../../app/js/file-bridge.js';
import { LogReader } from '../../app/js/log.js';

export let dir;
const make = (name, args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, join(dir, name)]);
const video = (s) => ['-f', 'lavfi', '-i', `testsrc=size=160x120:rate=10:duration=${s}`];
const tone = (s, rate, layout) => ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${s}:sample_rate=${rate},aformat=channel_layouts=${layout}`];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'v2a-'));
  make('stereo.mp4', [...video(6), ...tone(6, 44100, 'stereo'), '-c:v', 'libx264', '-c:a', 'aac']);
  make('surround.mkv', [...video(3), ...tone(3, 48000, '5.1(side)'), '-c:v', 'libx264', '-c:a', 'ac3']);
  make('lowrate-mono.avi', [...video(3), ...tone(3, 22050, 'mono'), '-c:v', 'mpeg4', '-c:a', 'pcm_s16le']);
  make('hires.mkv', [...video(3), ...tone(3, 96000, 'stereo'), '-c:v', 'libx264', '-c:a', 'flac']);
  make('phone.3gp', [...video(3), ...tone(3, 8000, 'mono'), '-c:v', 'mpeg4', '-c:a', 'aac']);
  make('web.webm', [...video(3), ...tone(3, 48000, 'stereo'), '-c:v', 'libvpx', '-c:a', 'libopus']);
  make('located.mp4', ['-i', join(dir, 'stereo.mp4'), '-c', 'copy', '-metadata', 'location=+36.1911+044.0092/', '-metadata', 'location-eng=+36.1911+044.0092/']);
  make('late.mkv', [...video(8), '-itsoffset', '3', ...tone(5, 44100, 'stereo'), '-c:v', 'libx264', '-c:a', 'aac']);
  make('whole.mkv', ['-i', join(dir, 'stereo.mp4'), '-c', 'copy']);
  const whole = await readFile(join(dir, 'whole.mkv'));
  await writeFile(join(dir, 'cut.mkv'), whole.subarray(0, whole.length / 2));
  make('silent.mp4', [...video(2), '-c:v', 'libx264']);
  await writeFile(join(dir, 'junk.mp4'), Buffer.alloc(50_000, 'not a video '));
});
after(() => rm(dir, { recursive: true, force: true }));

export async function convert(name, job, maxBytes = FORMATS[job.format].maxBytes) {
  const data = await readFile(join(dir, name));
  const core = await createFFmpegCore();
  const input = `/input.${name.split('.').pop()}`;
  mountInput(core.FS, input, data.length, (a, b) => new Uint8Array(data.subarray(a, b)));
  const finish = mountOutput(core.FS, '/output', maxBytes);
  const log = new LogReader();
  core.setLogger(({ message }) => log.push(message));
  const code = core.exec(...buildArgs({ ...job, input, output: '/output' }));
  const { chunks, size, tooBig } = finish();
  return { tooBig, problem: log.problem(code, size), bytes: Buffer.concat(chunks), log };
}

export async function probe(bytes, ext) {
  const file = join(dir, `out-${Math.random()}.${ext}`);
  await writeFile(file, bytes);
  // Decoding it completely also proves the file is not damaged.
  const errors = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(errors, '');
  const seconds = Number(/time=(\S+)/.exec(execFileSync('sh', ['-c', `ffmpeg -hide_banner -i "$1" -f null - 2>&1`, 'sh', file], { encoding: 'utf8' }).split('\r').pop())[1]
    .split(':').reduce((sum, part) => sum * 60 + Number(part), 0));
  const [stream] = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' })).streams;
  return { ...stream, seconds };
}

