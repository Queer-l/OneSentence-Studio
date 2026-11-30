const { randomUUID } = require('node:crypto');
const { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { replaceFile } = require('./config.cjs');

const htmlFile = /\.html?$/i;
const generatedSuffix = /--[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maximumRevision = 2 * 1024 * 1024;
const sandboxFrame = /<body><iframe title="[^"]*" sandbox="allow-scripts" srcdoc="([^"]*)"><\/iframe><\/body>/;
const htmlEntities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };

function readEditSource(html, level) {
  const frame = sandboxFrame.exec(html);
  const source = level?.html;
  if (!frame || typeof source !== 'string') return { source: html, render: (edited) => edited };
  const tail = escapeHtml(stripDoctype(source));
  if (!tail || !frame[1].endsWith(tail)) return { source: html, render: (edited) => edited };

  const end = frame.index + frame[0].indexOf(' srcdoc="') + ' srcdoc="'.length + frame[1].length;
  return {
    source,
    render: (edited) => html.slice(0, end - tail.length) + escapeHtml(stripDoctype(edited)) + html.slice(end)
  };
}

function stripDoctype(source) {
  return source.trim().replace(/^<!doctype\s+html\s*>/i, '');
}

function escapeHtml(source) {
  return source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const batchSize = 16;

async function mapBatched(items, mapper) {
  const results = new Array(items.length);
  for (let start = 0; start < items.length; start += batchSize) {
    const batch = items.slice(start, start + batchSize);
    await Promise.all(batch.map(async (item, offset) => {
      results[start + offset] = await mapper(item);
    }));
  }
  return results;
}

function validFilename(filename) {
  return typeof filename === 'string' && !/[/\\:\x00]/.test(filename) && htmlFile.test(filename);
}

async function readJson(path) {
  try {
    const info = await regularFile(path);
    if (!info || info.size > maximumRevision) return null;
    const value = JSON.parse(await readFile(path, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function createGameVersions(directory) {
  function level(filename) {
    return validFilename(filename) ? readJson(join(directory, filename, 'level.json')) : null;
  }

  async function record(filename, origin, levelFile) {
    const target = join(directory, filename);
    await mkdir(directory, { recursive: true });
    const staging = await mkdtemp(join(directory, '.pending-'));
    try {
      await writeFile(join(staging, 'origin.json'), JSON.stringify(origin), 'utf8');
      if (levelFile) await rename(levelFile, join(staging, 'level.json'));
      await rename(staging, target);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function replaceHtml(filename, path, output, levelFile, staging) {
    const target = join(directory, filename);
    const snapshot = join(target, 'level.json');
    const backup = join(staging, 'previous.level.json');
    const previous = await regularFile(snapshot);
    if (previous) await copyFile(snapshot, backup);
    await mkdir(target, { recursive: true });
    await replaceFile(levelFile, snapshot);
    try {
      await replaceFile(output, path);
    } catch (error) {
      if (previous) await replaceFile(backup, snapshot);
      else await rm(snapshot, { force: true });
      throw error;
    }
  }

  async function revision(filename, path, title) {
    if (!validFilename(filename)) return null;
    const info = await regularFile(path);
    if (!info || info.size > 8 * maximumRevision) return null;
    const html = await readFile(path, 'utf8');
    const sandbox = html.match(sandboxFrame);
    const stored = await level(filename);
    if (stored?.htmlEdited || stored?.tuning?.length || stored?.html === html.replace(/^\uFEFF/, '')) return stored;
    if (sandbox) {
      const original = sandbox[1].replace(/&(?:amp|lt|gt|quot);/g, (entity) => htmlEntities[entity])
        .replace(/\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy"[^\n]*>\n/, '\n');
      if (!stored || original.includes('window.gameForgeLevel = JSON.parse')) return { title, html: original };
    }
    if (stored) return stored;
    const encoded = html.match(/<script id="level" type="application\/octet-stream">([A-Za-z0-9+/=]+)<\/script>/)?.[1];
    if (!encoded) return null;
    try {
      const level = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
      return level && typeof level === 'object' && !Array.isArray(level) ? level : null;
    } catch {
      return null;
    }
  }

  async function nextVersion(taskId, minimum) {
    let version = minimum;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return version;
      throw error;
    }
    const candidates = entries.filter((entry) => entry.isDirectory() && validFilename(entry.name));
    const origins = await mapBatched(candidates,
      (entry) => readJson(join(directory, entry.name, 'origin.json')));
    for (const origin of origins) {
      if (origin?.taskId === taskId && Number.isSafeInteger(origin.version)) {
        version = Math.max(version, origin.version + 1);
      }
    }
    return version;
  }

  const originOf = (filename) =>
    validFilename(filename) ? readJson(join(directory, filename, 'origin.json')) : null;

  return {
    record,
    replaceHtml,
    level,
    revision,
    nextVersion,
    origin: originOf,
    origins: (filenames) => mapBatched(filenames, originOf),
    remove: (filename) => rm(join(directory, filename), { recursive: true, force: true })
  };
}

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

  async function publish(source, title, versions, origin, levelFile) {
    await prepare();
    const name = String(title ?? '').replace(/[.<>:"/\\|?*\x00-\x1f]/g, ' ')
      .trim().split(/\s+/).join(' ').slice(0, 70).trimEnd() || '未命名游戏';
    const filename = name + '--' + randomUUID() + '.html';
    const path = join(directory, filename);
    if (versions) await versions.record(filename, origin, levelFile);
    try {
      await rename(source, path);
    } catch (error) {
      if (versions) await versions.remove(filename);
      throw error;
    }
    return path;
  }

  async function list() {
    await prepare();
    const entries = await readdir(directory, { withFileTypes: true });
    const games = await mapBatched(entries.filter((entry) => entry.isFile() && htmlFile.test(entry.name)),
      async ({ name: filename }) => {
        const info = await regularFile(join(directory, filename));
        if (!info) return null;
        const title = filename.replace(htmlFile, '').replace(generatedSuffix, '') || filename;
        return { filename, title, modifiedAt: info.mtimeMs };
      });
    return games.filter(Boolean)
      .sort((left, right) => right.modifiedAt - left.modifiedAt || left.filename.localeCompare(right.filename));
  }

  async function find(filename) {
    if (!validFilename(filename)) return null;
    const path = join(directory, filename);
    return await regularFile(path) ? path : null;
  }

  async function saveDraft(drafts, filename) {
    if (await find(filename)) return true;
    const source = await drafts.find(filename);
    if (!source) return Boolean(await find(filename));
    await prepare();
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

module.exports = { createGameLibrary, createGameVersions, readEditSource };
