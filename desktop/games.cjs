const { createHash, randomUUID } = require('node:crypto');
const { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { replaceFile } = require('./config.cjs');
const { readTuning, validatedTuning } = require('./tuning.cjs');

const htmlFile = /\.html?$/i;
const generatedSuffix = /--[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maximumRevision = 2 * 1024 * 1024;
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
const maxCoverBytes = 1024 * 1024;
const sandboxFrame = /<body><iframe title="[^"]*" sandbox="allow-scripts" srcdoc="([^"]*)"><\/iframe><\/body>/;
const htmlEntities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };

const sandboxHead = /^<!doctype html>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="[^"\n]*">\n/;
const tuningBootstrap = /^<script id="gameforge-tuning" type="application\/octet-stream">[A-Za-z0-9+/=]+<\/script>\s*<script>\(\(\) => \{[\s\S]*?\}\)\(\);<\/script>\n/;

function readEditSource(html) {
  const frame = sandboxFrame.exec(html);
  const document = frame?.[1].replace(/&(?:amp|lt|gt|quot);/g, (entity) => htmlEntities[entity]);
  const head = document?.match(sandboxHead)?.[0];
  if (!head) return { source: html.replace(/^\uFEFF/, ''), render: (edited) => edited };

  const body = document.slice(head.length);
  const tuning = body.match(tuningBootstrap)?.[0] ?? '';
  const start = frame.index + frame[0].indexOf(' srcdoc="') + ' srcdoc="'.length;
  const end = start + frame[1].length;
  return {
    source: '<!doctype html>' + body.slice(tuning.length),
    render: (edited) => html.slice(0, start) + escapeHtml(head + tuning + stripDoctype(edited)) + html.slice(end)
  };
}

function stripDoctype(source) {
  return source.trim().replace(/^<!doctype\s+html\s*>/i, '');
}

function escapeHtml(source) {
  return source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function validFilename(filename) {
  return typeof filename === 'string' && !/[/\\:\x00]/.test(filename) && htmlFile.test(filename);
}

function coverMime(bytes) {
  if (!bytes.length || bytes.length > maxCoverBytes) return null;
  const header = bytes.subarray(0, 12).toString('hex');
  if (header.startsWith('89504e470d0a1a0a')) return 'image/png';
  if (header.startsWith('ffd8ff')) return 'image/jpeg';
  if (header.length === 24 && header.startsWith('52494646') && header.endsWith('57454250')) return 'image/webp';
  return null;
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
  function legacyLevel(filename) {
    return validFilename(filename) ? readJson(join(directory, filename, 'level.json')) : null;
  }

  async function record(filename, origin) {
    const target = join(directory, filename);
    await mkdir(directory, { recursive: true });
    const staging = await mkdtemp(join(directory, '.pending-'));
    try {
      await writeFile(join(staging, 'origin.json'), JSON.stringify(origin), 'utf8');
      await rename(staging, target);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function replaceHtml(filename, path, output, origin, staging) {
    if (!origin) return replaceFile(output, path);
    const metadata = join(directory, filename, 'origin.json');
    const update = join(staging, 'origin.json');
    await writeFile(update, JSON.stringify({ ...origin, htmlEdited: true }), 'utf8');
    await replaceFile(update, metadata);
    try {
      await replaceFile(output, path);
    } catch (error) {
      await writeFile(update, JSON.stringify(origin), 'utf8');
      await replaceFile(update, metadata);
      throw error;
    }
  }

  async function wasEdited(filename, origin) {
    if (!validFilename(filename)) return false;
    return origin?.htmlEdited === true ||
      (await legacyLevel(filename))?.htmlEdited === true;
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
    wasEdited,
    legacyLevel,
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
  const covers = join(directory, '.covers');

  function coverPath(filename) {
    return join(covers, createHash('sha256').update(filename).digest('hex'));
  }

  async function prepare() {
    await mkdir(directory, { recursive: true });
  }

  async function publish(source, title, versions, origin, signal) {
    await prepare();
    const name = String(title ?? '').replace(/[.<>:"/\\|?*\x00-\x1f]/g, ' ')
      .trim().split(/\s+/).join(' ').slice(0, 70).trimEnd() || '未命名游戏';
    const filename = name + '--' + randomUUID() + '.html';
    const path = join(directory, filename);
    signal?.throwIfAborted();
    if (versions) await versions.record(filename, origin);
    let published = false;
    try {
      signal?.throwIfAborted();
      await rename(source, path);
      published = true;
      signal?.throwIfAborted();
    } catch (error) {
      if (published) await rm(path, { force: true });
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
        return { filename, title, modifiedAt: info.mtimeMs, hasCover: Boolean(await regularFile(coverPath(filename))) };
      });
    return games.filter(Boolean)
      .sort((left, right) => right.modifiedAt - left.modifiedAt || left.filename.localeCompare(right.filename));
  }

  async function find(filename) {
    if (!validFilename(filename)) return null;
    const path = join(directory, filename);
    return await regularFile(path) ? path : null;
  }

  async function comparisonParameters(filename, versions) {
    if (!validFilename(filename)) return null;
    const path = join(directory, filename);
    const info = await regularFile(path);
    if (!info) return null;
    let parameters = info.size <= 8 * maximumRevision ? readTuning(await readFile(path, 'utf8')) : [];
    if (!parameters.length) parameters = validatedTuning((await versions.legacyLevel(filename))?.tuning);
    return parameters.map(({ id, label, unit = '', default: value }) => ({ id, label, unit, value }));
  }

  async function readCover(filename) {
    if (!await find(filename)) return null;
    const path = coverPath(filename);
    const info = await regularFile(path);
    if (!info || info.size > maxCoverBytes) return null;
    const bytes = await readFile(path);
    const mime = coverMime(bytes);
    return mime ? { mime, bytes: bytes.toString('base64') } : null;
  }

  async function saveCover(filename, bytes) {
    if (!await find(filename)) return false;
    await mkdir(covers, { recursive: true });
    const temporary = join(covers, '.pending-' + randomUUID());
    try {
      await writeFile(temporary, bytes, { flag: 'wx' });
      await replaceFile(temporary, coverPath(filename));
    } finally {
      await rm(temporary, { force: true });
    }
    return true;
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

  return { directory, prepare, publish, list, find, saveDraft, readCover, saveCover, comparisonParameters };
}

module.exports = { createGameLibrary, createGameVersions, readEditSource, coverMime, maxCoverBytes };
