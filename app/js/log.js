// Reads what ffmpeg prints: how long the source is, how long the result came
// out, and why it failed. (Live progress cannot come from here: ffmpeg redraws
// one line for it, and the core only passes on lines once they are finished.)

const toSeconds = (h, m, s) => Number(h) * 3600 + Number(m) * 60 + Number(s);

export class LogReader {
  duration = null;
  time = 0;
  // The source stops before its own end, as after an interrupted download.
  incomplete = false;
  #noAudio = false;
  #unsupported = false;
  #badFile = false;
  #empty = false;
  #tail = [];

  push(line) {
    this.#tail.push(line);
    if (this.#tail.length > 30) this.#tail.shift();

    if (this.duration === null) {
      const d = /^\s*Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
      if (d) this.duration = toSeconds(d[1], d[2], d[3]);
    }
    if (/does not contain any stream|matches no streams/.test(line)) this.#noAudio = true;
    if (/no decoder found for/i.test(line)) this.#unsupported = true;
    if (/partial file|File ended prematurely/i.test(line)) this.incomplete = true;
    if (/Invalid data found when processing input|moov atom not found|could not find codec parameters/i.test(line)) this.#badFile = true;
    if (/Output file is empty|audio:0\s?Ki?B/.test(line)) this.#empty = true;

    const t = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
    if (t) this.time = toSeconds(t[1], t[2], t[3]);
  }

  // null when the run gave a usable file, else 'no-audio' | 'unsupported' | 'bad-file' |
  // 'empty' | 'failed'.
  problem(exitCode, outputSize) {
    if (this.#noAudio) return 'no-audio';
    if (exitCode !== 0 && this.#unsupported) return 'unsupported';
    if (exitCode !== 0) return this.#badFile ? 'bad-file' : 'failed';
    if (this.#empty || outputSize === 0) return 'empty';
    return null;
  }

  get tail() {
    return this.#tail.join('\n');
  }
}
