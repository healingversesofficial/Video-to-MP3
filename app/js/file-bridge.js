// Connects ffmpeg's virtual file system to real files without loading a whole
// video into memory: the input is read from disk window by window, and the
// output is kept as a list of fixed-size chunks instead of one growing array.

const READ_WINDOW = 4 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const EINVAL = 28;
const EFBIG = 22;

function seek(FS, stream, offset, whence, size) {
  const position = offset + (whence === 1 ? stream.position : whence === 2 ? size : 0);
  if (position < 0) throw new FS.ErrnoError(EINVAL);
  return position;
}

// `readSlice(start, end)` must return a Uint8Array synchronously.
export function mountInput(FS, path, size, readSlice) {
  let window = new Uint8Array(0);
  let windowStart = 0;

  const node = FS.create(path, 0o444);
  node.contents = null;
  node.node_ops = {
    ...node.node_ops,
    getattr: (n) => ({
      dev: 1, ino: n.id, mode: n.mode, nlink: 1, uid: 0, gid: 0, rdev: 0, size,
      atime: new Date(0), mtime: new Date(0), ctime: new Date(0),
      blksize: 4096, blocks: Math.ceil(size / 4096),
    }),
  };
  node.stream_ops = {
    llseek: (stream, offset, whence) => seek(FS, stream, offset, whence, size),
    read(stream, buffer, offset, length, position) {
      if (position >= size) return 0;
      if (position < windowStart || position >= windowStart + window.length) {
        window = readSlice(position, Math.min(size, position + Math.max(READ_WINDOW, length)));
        windowStart = position;
      }
      const from = position - windowStart;
      const part = window.subarray(from, from + length);
      buffer.set(part, offset);
      return part.length;
    },
  };
}

// Returns a function that hands over the finished file as an array of chunks.
// Writing past `maxBytes` fails and is reported as `tooBig`.
export function mountOutput(FS, path, maxBytes = Infinity) {
  const chunks = [];
  let size = 0;
  let tooBig = false;

  const node = FS.create(path, 0o666);
  node.contents = null;
  node.node_ops = {
    ...node.node_ops,
    getattr: (n) => ({
      dev: 1, ino: n.id, mode: n.mode, nlink: 1, uid: 0, gid: 0, rdev: 0, size,
      atime: new Date(0), mtime: new Date(0), ctime: new Date(0),
      blksize: 4096, blocks: Math.ceil(size / 4096),
    }),
    setattr(n, attr) {
      if (attr.size === 0) {
        chunks.length = 0;
        size = 0;
      }
    },
  };
  node.stream_ops = {
    llseek: (stream, offset, whence) => seek(FS, stream, offset, whence, size),
    read(stream, buffer, offset, length, position) {
      const end = Math.min(size, position + length);
      let done = 0;
      while (position + done < end) {
        const at = position + done;
        const part = chunks[Math.floor(at / CHUNK)].subarray(at % CHUNK, Math.min(CHUNK, (at % CHUNK) + end - at));
        buffer.set(part, offset + done);
        done += part.length;
      }
      return done;
    },
    write(stream, buffer, offset, length, position) {
      if (position + length > maxBytes) {
        tooBig = true;
        throw new FS.ErrnoError(EFBIG);
      }
      while (chunks.length * CHUNK < position + length) chunks.push(new Uint8Array(CHUNK));
      let done = 0;
      while (done < length) {
        const at = position + done;
        const n = Math.min(length - done, CHUNK - (at % CHUNK));
        chunks[Math.floor(at / CHUNK)].set(buffer.subarray(offset + done, offset + done + n), at % CHUNK);
        done += n;
      }
      size = Math.max(size, position + length);
      return length;
    },
  };

  return () => {
    const last = chunks.length - 1;
    if (last >= 0) chunks[last] = chunks[last].slice(0, size - last * CHUNK);
    return { chunks, size, tooBig };
  };
}
