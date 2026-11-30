const { build } = require('esbuild');
const { readFile, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const directory = join(root, 'desktop', 'editor-assets');

async function bundleEditor() {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['desktop/html-code-editor.mjs'],
    outfile: join(directory, 'editor.js'),
    bundle: true,
    minify: true,
    globalName: 'htmlCodeEditor',
    format: 'iife',
    metafile: true
  });
  const packages = new Set(Object.keys(metafile.inputs).flatMap((file) => {
    const dependency = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
    return dependency ? [dependency[1]] : [];
  }));
  const licenses = await Promise.all([...packages].sort().map(async (name) => {
    const license = await readFile(join(root, 'node_modules', name, 'LICENSE'), 'utf8');
    return name + '\n\n' + license.trim();
  }));
  await writeFile(join(directory, 'third-party-licenses.txt'), licenses.join('\n\n') + '\n');
}

bundleEditor().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
