const { BrowserWindow, WebContentsView, net, protocol, session } = require('electron');
const { randomUUID } = require('node:crypto');
const { realpath, stat } = require('node:fs/promises');
const { basename, dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');
const { pathToFileURL } = require('node:url');
const { tuningValues } = require('./tuning.cjs');

const scheme = 'gameforge-preview';
const toolbarHeight = 60;
const diagnosticsHeight = 150;
const tuningWidth = 300;
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

function resourceName(url, origin) {
  try {
    const parsed = new URL(url);
    if (url.startsWith(origin)) return decodeURIComponent(parsed.pathname.slice(1));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin + parsed.pathname;
  } catch {}
  return String(url).slice(0, 180);
}

function createPreview() {
  const isolated = session.fromPartition('gameforge-preview', { cache: false });
  let current;

  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', (event) => event.preventDefault());
  isolated.webRequest.onBeforeRequest((details, callback) => {
    const allowed = current && (details.url.startsWith(current.origin) || /^(?:data:|blob:|about:blank$)/.test(details.url));
    if (!allowed && current) current.report('资源', '预览仅加载本地资源：' + resourceName(details.url, current.origin));
    callback({ cancel: !allowed });
  });
  isolated.protocol.handle(scheme, async (request) => {
    const preview = current;
    if (!preview || !request.url.startsWith(preview.origin)) return new Response(null, { status: 404 });
    const pathname = new URL(request.url).pathname;
    if (pathname === preview.entryPath) {
      const html = preview.entryHtml();
      if (html !== undefined) return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    try {
      if (!preview.root) throw new Error('No local resource directory');
      const parts = decodeURIComponent(pathname).slice(1).split('/');
      if (parts.some((part) => !part || part.startsWith('.') || /[\\:\x00]/.test(part))) throw new Error('Invalid resource');
      const file = await realpath(resolve(preview.root, ...parts));
      const within = relative(preview.root, file);
      if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within) ||
          within.split(sep).some((part) => part.startsWith('.')) || !(await stat(file)).isFile()) {
        throw new Error('Resource outside game directory');
      }
      return await net.fetch(pathToFileURL(file).href, { headers: request.headers });
    } catch {
      if (pathname !== '/favicon.ico') preview.report('资源', '加载失败：' + resourceName(request.url, preview.origin));
      return new Response(null, { status: 404 });
    }
  });

  return async (parent, { source, title, theme, tuning, html }) => {
    const root = source ? await realpath(dirname(source)) : null;
    current?.window.destroy();
    const window = new BrowserWindow({
      parent, show: false, width: 1050, height: 790, minWidth: 620, minHeight: 450,
      icon: join(__dirname, 'app-icon.png'),
      title: '试玩预览', autoHideMenuBar: true,
      webPreferences: { preload: join(__dirname, 'preview-preload.cjs'), sandbox: true, contextIsolation: true }
    });
    const view = new WebContentsView({
      webPreferences: { session: isolated, sandbox: true, contextIsolation: true, devTools: false }
    });
    const contents = view.webContents;
    const origin = scheme + '://' + randomUUID() + '/';
    const url = origin + (source ? encodeURIComponent(basename(source)) : 'game.html');
    const parameters = tuning?.parameters ?? [];
    let values = Object.fromEntries(parameters.map((parameter) => [parameter.id, parameter.default]));
    const state = { title, theme: theme === 'dark' ? 'dark' : 'light', loading: true, issues: [], parameters };
    let shellReady = false;
    let load = 0;
    let layoutTimer;

    function publish() {
      if (shellReady && !window.isDestroyed()) window.webContents.send('preview:state', state);
    }

    function report(type, message) {
      const text = String(message).slice(0, 700);
      if (state.issues.length >= 30 || state.issues.some((item) => item.type === type && item.text === text)) return;
      state.issues.push({ type, text });
      publish();
    }

    async function applyTuning() {
      const payload = JSON.stringify({ type: 'gameforge:settings', values });
      await contents.executeJavaScript(
        'document.querySelector("iframe")?.contentWindow?.postMessage(' + payload + ', "*")');
    }

    async function reload() {
      const request = ++load;
      state.issues = [];
      state.loading = true;
      publish();
      try {
        await contents.loadURL(url);
        if (parameters.length && request === load) await applyTuning();
      } catch {
        if (request === load && !contents.isDestroyed()) report('页面', '无法加载游戏 HTML。');
      } finally {
        if (request === load) {
          state.loading = false;
          publish();
        }
      }
    }

    function applyLayout() {
      if (window.isDestroyed()) return;
      const [width, height] = window.getContentSize();
      view.setBounds({
        x: 0, y: toolbarHeight, width: width - (parameters.length ? tuningWidth : 0),
        height: Math.max(0, height - toolbarHeight - diagnosticsHeight)
      });
    }

    function layout() {
      if (layoutTimer !== undefined) return;
      layoutTimer = setTimeout(() => {
        layoutTimer = undefined;
        applyLayout();
      }, 16);
      layoutTimer.unref?.();
    }

    const preview = { window, root, origin, report, entryPath: new URL(url).pathname,
      entryHtml: () => tuning ? tuning.htmlFor(values) : html };
    current = preview;
    window.setTitle(title + ' · 试玩预览');
    window.contentView.addChildView(view);
    window.on('resize', layout);
    window.on('closed', () => {
      if (layoutTimer !== undefined) clearTimeout(layoutTimer);
      if (current === preview) current = undefined;
      if (!contents.isDestroyed()) contents.close();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.ipc.on('preview:reload', (event) => {
      if (event.senderFrame === window.webContents.mainFrame) reload();
    });
    window.webContents.ipc.handle('preview:tune', async (event, input) => {
      if (event.senderFrame !== window.webContents.mainFrame || !parameters.length) return false;
      const next = tuningValues(parameters, input);
      if (!next) return false;
      values = next;
      if (state.loading) return true;
      try {
        await applyTuning();
        return true;
      } catch {
        return false;
      }
    });
    window.webContents.ipc.handle('preview:save-tuning', async (event, input) => {
      if (event.senderFrame !== window.webContents.mainFrame || !parameters.length) return null;
      const next = tuningValues(parameters, input);
      return next ? tuning.saveVersion(next) : null;
    });

    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame || !(event.url.startsWith(origin) || /^(?:data:|blob:|about:blank$)/.test(event.url))) {
        event.preventDefault();
      }
    });
    contents.on('console-message', (event) => {
      if (event.level !== 'error') return;
      const sourceName = event.sourceId?.startsWith(origin) ? resourceName(event.sourceId, origin) : '';
      const location = sourceName && event.lineNumber > 0 ? sourceName + ':' + event.lineNumber + ' · ' : '';
      report('控制台', location + event.message);
    });
    contents.on('render-process-gone', () => report('页面', '游戏进程已退出，请重新加载。'));
    applyLayout();
    try {
      await window.loadFile(join(__dirname, 'preview.html'));
      shellReady = true;
      if (!window.isDestroyed()) {
        window.show();
        reload();
      }
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
  };
}

module.exports = { createPreview };
