const { appendFile, mkdir, open } = require('node:fs/promises');
const { join } = require('node:path');

const previewBytes = 96 * 1024;

function createLog(directory) {
  const filename = 'gameforge.log';
  const path = join(directory, filename);
  let pending = Promise.resolve();

  function record(event, fields = {}) {
    const line = JSON.stringify({ time: new Date().toISOString(), event, ...fields }) + '\n';
    pending = pending.then(async () => {
      await mkdir(directory, { recursive: true });
      await appendFile(path, line, 'utf8');
    }).catch((error) => {
      console.error('GameForge log write failed:', error.code || error.name);
    });
  }

  async function read() {
    await pending;
    let file;
    try {
      file = await open(path, 'r');
      const { size } = await file.stat();
      const start = Math.max(0, size - previewBytes);
      const buffer = Buffer.alloc(size - start);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
      const text = buffer.subarray(0, bytesRead).toString('utf8');
      if (!start) return { filename, text, truncated: false };
      const boundary = text.indexOf('\n');
      return { filename, text: boundary >= 0 && boundary < text.length - 1 ? text.slice(boundary + 1) : text,
        truncated: true };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { filename, text: '', truncated: false };
    } finally {
      await file?.close();
    }
  }

  return { directory, record, read, flush: () => pending };
}

module.exports = { createLog };
