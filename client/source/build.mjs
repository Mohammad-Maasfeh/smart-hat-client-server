// Builds client/index.html: one file with every script, style and font inside,
// so it opens by double-click (file://) with no server and no internet.
//   npm install      (once: three.js and esbuild)
//   npm run build
//
// The files in kit/ are copies of the design kit, unchanged but for a few comments.
// The kit loads some of its parts at run time with
//   import(new URL('moments/moments.js', import.meta.url).href)
// which a browser refuses from file://. The plugin below swaps those few
// expressions for imports esbuild can bundle; nothing else in the kit changes.

import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '..', 'index.html');
const rel = (p) => path.join(here, p);

const kitPlugin = {
  name: 'kit-file-url',
  setup(b) {
    b.onLoad({ filter: /[\\/]kit[\\/](system|moments[\\/]moments)\.js$/ }, async (args) => {
      let code = await readFile(args.path, 'utf8');
      const swaps = [
        // system.js: the moments core
        ["import(new URL('moments/moments.js', HERE).href)", "import('./moments/moments.js')"],
        // moments.js: each dealt moment's module and stylesheet (the stylesheet is inlined in the page CSS)
        ['import(new URL(`${id}/moment.js`, BASE).href)', '__bundledMoment(id)'],
        ['css(new URL(`${id}/moment.css`, BASE).href)', 'Promise.resolve()'],
      ];
      for (const [from, to] of swaps) if (code.includes(from)) code = code.replace(from, to);
      if (args.path.endsWith('moments.js')) {
        code += "\nfunction __bundledMoment(id) { return id === 'counter-rolls' ? import('./counter-rolls/moment.js') : Promise.reject(new Error('moment not bundled: ' + id)); }\n";
      }
      return { contents: code, loader: 'js', resolveDir: path.dirname(args.path) };
    });
  },
};

// the hat's own sketch, shown in the page (src/code.js): read from the Arduino folder at every build, so
// the page always shows the file on disk. (Its arduino_secrets.h, with the hotspot password, is never read.)
const sketchPath = path.resolve(here, '..', '..', 'arduino', 'smart_hat_8way', 'smart_hat_8way.ino');
const sketch = await readFile(sketchPath, 'utf8').catch(() => {
  throw new Error('The page shows the hat\'s sketch, and it was not found at ' + sketchPath);
});

// the MATLAB program (src/code.js shows it beside the sketch), read the same way
const matlabPath = path.resolve(here, '..', '..', 'matlab', 'smart_hat_matlab.m');
const matlab = await readFile(matlabPath, 'utf8').catch(() => {
  throw new Error('The page shows the MATLAB program, and it was not found at ' + matlabPath);
});

const js = await build({
  entryPoints: [rel('src/main.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
  target: ['chrome110', 'firefox115', 'safari16'],
  legalComments: 'inline',
  define: { 'import.meta.url': JSON.stringify('file:///smart-hat/kit/system.js'), __SKETCH_INO__: JSON.stringify(sketch), __MATLAB_M__: JSON.stringify(matlab) },
  plugins: [kitPlugin],
  logLevel: 'warning',
});

const font = async (file) => (await readFile(rel('fonts/' + file))).toString('base64');
const fonts = `
@font-face { font-family: "Manrope"; font-style: normal; font-weight: 400 700; font-display: swap;
  src: url(data:font/woff2;base64,${await font('manrope-latin.woff2')}) format("woff2"); }
@font-face { font-family: "JetBrains Mono"; font-style: normal; font-weight: 400 500; font-display: swap;
  src: url(data:font/woff2;base64,${await font('jetbrains-mono-latin.woff2')}) format("woff2"); }
`;
const cssSource = [
  fonts,
  await readFile(rel('kit/system.css'), 'utf8'),
  await readFile(rel('kit/motion/motion.css'), 'utf8'),
  await readFile(rel('kit/moments/counter-rolls/moment.css'), 'utf8'),
  await readFile(rel('src/styles.css'), 'utf8'),
].join('\n');
const css = await build({
  stdin: { contents: cssSource, loader: 'css', resolveDir: here },
  bundle: false,
  minify: true,
  write: false,
  target: ['chrome110', 'firefox115', 'safari16'],
  logLevel: 'warning',
});

const script = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const style = css.outputFiles[0].text.replace(/<\/style/gi, '<\\/style');
let html = await readFile(rel('index.template.html'), 'utf8');
html = html.replace('/*@@CSS@@*/', () => style).replace('/*@@JS@@*/', () => script);
await writeFile(out, html);
console.log(`index.html: ${(html.length / 1024).toFixed(0)} KB (script ${(script.length / 1024).toFixed(0)} KB, style ${(style.length / 1024).toFixed(0)} KB)`);
