const { randomUUID } = require('node:crypto');
const { mkdir, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const jarName = /^[^/\\:*?"<>|\x00-\x1f]+\.jar$/i;
const modelFormats = new Set(['openai', 'responses', 'anthropic']);

async function replaceFile(temporary, path) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporary, path);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 5) throw error;
      await delay(40 * (attempt + 1));
    }
  }
}

function createConfigStore(home) {
  const path = join(home, 'config.json');
  // 插件 JAR 目录：源码运行在 runtime/plugins，安装版在用户数据目录。
  const pluginDirectory = join(home, 'plugins');
  let pending = Promise.resolve();

  async function read() {
    try {
      const config = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
      if (!config || typeof config !== 'object' || Array.isArray(config) ||
          (config.enabledPlugins != null && !Array.isArray(config.enabledPlugins)) ||
          (config.modelProfiles != null && !Array.isArray(config.modelProfiles)) ||
          (config.customTemplates != null && !Array.isArray(config.customTemplates))) {
        throw new Error('Invalid configuration.');
      }
      return config;
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  }

  function update(change) {
    const write = pending.then(async () => {
      const config = await read();
      change(config);
      await mkdir(home, { recursive: true });
      const temporary = join(home, 'config-' + randomUUID() + '.tmp');
      try {
        await writeFile(temporary, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
        await replaceFile(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    pending = write.catch(() => {});
    return write;
  }

  // 只列出普通 .jar 文件；目录不存在时视为没有插件。
  async function pluginNames() {
    try {
      const files = await readdir(pluginDirectory, { withFileTypes: true });
      return files.filter((file) => file.isFile() && jarName.test(file.name)).map((file) => file.name);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  return { read, update, pluginDirectory, pluginNames };
}

function validProfile(profile) {
  return Boolean(profile) && typeof profile === 'object' && !Array.isArray(profile) &&
    typeof profile.id === 'string' && profile.id.length > 0 && profile.id.length <= 100 &&
    typeof profile.name === 'string' && profile.name.length <= 80 &&
    modelFormats.has(profile.format) &&
    typeof profile.modelBaseUrl === 'string' && profile.modelBaseUrl.length <= 500 &&
    typeof profile.modelName === 'string' && profile.modelName.length <= 120;
}

function modelProfiles(config) {
  if (Array.isArray(config.modelProfiles)) return config.modelProfiles.filter(validProfile);
  if (config.modelMode !== 'online') return [];
  return [{
    id: 'legacy',
    name: '原有模型配置',
    format: config.modelFormat || 'openai',
    modelBaseUrl: config.modelBaseUrl || '',
    useExactModelUrl: config.useExactModelUrl === true,
    modelName: config.modelName || '',
    useEnvironmentKey: true
  }];
}

function activeProfileId(config) {
  return config.modelMode === 'online' ? config.activeModelProfileId ?? 'legacy' : null;
}

function settings(config) {
  return {
    activeProfileId: activeProfileId(config),
    profiles: modelProfiles(config).map(({ id, name, format, modelBaseUrl, useExactModelUrl, modelName, encryptedKey, useEnvironmentKey }) => ({
      id, name, format, modelBaseUrl, modelName, useExactModelUrl: useExactModelUrl === true,
      hasApiKey: Boolean(useEnvironmentKey ? process.env.GAMEFORGE_MODEL_API_KEY?.trim() : encryptedKey)
    }))
  };
}

function profileFromInput(input, allowEmptyKey = false) {
  if (!modelFormats.has(input?.format)) return null;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const endpoint = typeof input.modelBaseUrl === 'string' ? input.modelBaseUrl.trim() : '';
  const modelName = typeof input.modelName === 'string' ? input.modelName.trim() : '';
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (!name || name.length > 80 || endpoint.length > 500 || !modelName || modelName.length > 120 ||
      (!(allowEmptyKey && !apiKey) && !/^[\x21-\x7e]{1,500}$/.test(apiKey))) return null;
  try {
    const url = new URL(endpoint);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname ||
        url.username || url.password || endpoint.includes('?') || endpoint.includes('#')) return null;
    const useExactModelUrl = input.useExactModelUrl === true;
    return { name, format: input.format, modelBaseUrl: url.href, useExactModelUrl, modelName, apiKey };
  } catch {
    return null;
  }
}

module.exports = { createConfigStore, modelProfiles, activeProfileId, settings, profileFromInput, replaceFile };
