const { randomUUID } = require('node:crypto');
const { lstat, mkdir, readdir, rename } = require('node:fs/promises');
const { join } = require('node:path');

const htmlFile = /\.html?$/i;
const generatedSuffix = /--[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

async function regularFile(path) {
  try {
    const info = await lstat(path);
    return info.isFile() ? info : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function createGameLibrary(directory) {
  async function prepare() {
    await mkdir(directory, { recursive: true });
  }

  async function publish(source, title) {
    const name = String(title ?? '').replace(/[.<>:"/\\|?*\x00-\x1f]/g, ' ')
      .trim().split(/\s+/).join(' ').slice(0, 70).trimEnd() || '未命名游戏';
    const filename = name + '--' + randomUUID() + '.html';
    const path = join(directory, filename);
    await rename(source, path);
    return path;
  }

  async function list() {
    await prepare();
    const entries = await readdir(directory, { withFileTypes: true });
    const games = await Promise.all(entries.filter((entry) => entry.isFile() && htmlFile.test(entry.name))
      .map(async ({ name: filename }) => {
        const info = await regularFile(join(directory, filename));
        if (!info) return null;
        const title = filename.replace(htmlFile, '').replace(generatedSuffix, '') || filename;
        return { filename, title, modifiedAt: info.mtimeMs };
      }));
    return games.filter(Boolean)
      .sort((left, right) => right.modifiedAt - left.modifiedAt || left.filename.localeCompare(right.filename));
  }

  async function find(filename) {
    if (typeof filename !== 'string' || /[/\\:\x00]/.test(filename) || !htmlFile.test(filename)) return null;
    const path = join(directory, filename);
    return await regularFile(path) ? path : null;
  }

  async function saveDraft(drafts, filename) {
    if (await find(filename)) return true;
    const source = await drafts.find(filename);
    if (!source) return Boolean(await find(filename));
    try {
      await rename(source, join(directory, filename));
      return true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return Boolean(await find(filename));
    }
  }

  return { directory, prepare, publish, list, find, saveDraft };
}

module.exports = { createGameLibrary };
