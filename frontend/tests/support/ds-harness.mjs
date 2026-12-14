// The harness the base-component tests render in: src/styles.css compiled
// with the project's PostCSS + Tailwind, a small Angular host compiled by
// @angular/compiler-cli and bundled with esbuild, and a headless Chromium
// page that carries both.
//
//   node --test tests/ds_*.test.mjs
//
// esbuild is resolved through @angular/build (already a devDependency), so
// this adds no dependency: the unit test framework stays feature 73's call.

/* global document, window, getComputedStyle */

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const FE_ROOT = resolve(__dirname, '../..');

let cssPromise = null;
let bundlePromise = null;

// The compiled stylesheet, cached per process. R11 compares the ds-* class
// names of this string with the ones docs/design-system.md section 9 lists.
export function compiledCss() {
  cssPromise ??= (async () => {
    const [{ default: postcss }, { default: tailwind }] = await Promise.all([
      import('postcss'),
      import('@tailwindcss/postcss'),
    ]);
    const from = resolve(FE_ROOT, 'src/styles.css');
    const result = await postcss([tailwind()]).process(readFileSync(from, 'utf8'), { from });
    return result.css;
  })();
  return cssPromise;
}

// The bundle of the harness host, cached per process.
//
// The host is compiled by @angular/compiler-cli (AOT) before esbuild bundles
// it: Angular 22 JIT does not register signal inputs, so a component that
// declares them with input()/model() — app-segmented does — renders without
// its inputs in a JIT bundle. AOT is what `ng build` does for the app, so the
// harness compiles the same way. Material's partial declarations still link at
// runtime through the JIT compiler that main.ts imports.
const AOT_OUT_DIR = resolve(FE_ROOT, '.angular/ds-harness-aot');

function compileHarness() {
  const packagePath = realpathSync(
    resolve(FE_ROOT, 'node_modules/@angular/compiler-cli/package.json'),
  );
  const { bin } = JSON.parse(readFileSync(packagePath, 'utf8'));
  const ngc = resolve(dirname(packagePath), bin.ngc);

  rmSync(AOT_OUT_DIR, { recursive: true, force: true });

  try {
    execFileSync(
      process.execPath,
      [ngc, '-p', resolve(FE_ROOT, 'tests/support/ds-harness/tsconfig.json')],
      { cwd: FE_ROOT, encoding: 'utf8', stdio: 'pipe' },
    );
  } catch (error) {
    throw new Error(
      'the harness host did not compile: ' + (error.stdout ?? '') + (error.stderr ?? ''),
      { cause: error },
    );
  }
}

export function harnessBundle() {
  bundlePromise ??= (async () => {
    compileHarness();

    const require = createRequire(
      realpathSync(resolve(FE_ROOT, 'node_modules/@angular/build/package.json')),
    );
    const esbuildModule = await import(pathToFileURL(require.resolve('esbuild')).href);
    const esbuild = esbuildModule.default ?? esbuildModule;
    const result = await esbuild.build({
      absWorkingDir: FE_ROOT,
      entryPoints: [resolve(AOT_OUT_DIR, 'tests/support/ds-harness/main.js')],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
    });
    return result.outputFiles[0].text;
  })();
  return bundlePromise;
}

// A closing tag inside an inline block would end it early.
const escapeInline = (text, tag) => text.split('</' + tag).join('<\\/' + tag);

function pageHtml(theme, css, bundle) {
  return [
    '<!doctype html>',
    '<html data-theme="' + theme + '">',
    '<head>',
    '<meta charset="utf-8" />',
    '<style>' + escapeInline(css, 'style') + '</style>',
    '</head>',
    '<body>',
    '<app-harness></app-harness>',
    '<script type="module">' + escapeInline(bundle, 'script') + '</script>',
    '</body>',
    '</html>',
  ].join('\n');
}

// Opens one page per theme/media combination. The page errors the harness
// collected (uncaught exceptions and console errors) come back with it, so a
// test can fail on them instead of reading a silently broken DOM.
export async function openHarness({ theme = 'light', reducedMotion = 'no-preference' } = {}) {
  const [css, bundle] = await Promise.all([compiledCss(), harnessBundle()]);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];

  // A selector that does not resolve should fail the test in seconds, not
  // hold the suite for the 30s Playwright default.
  page.setDefaultTimeout(10_000);

  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.emulateMedia({ reducedMotion });
  await page.setContent(pageHtml(theme, css, bundle));

  try {
    await page.waitForSelector('[data-harness-ready]', { timeout: 30_000 });
  } catch (error) {
    await browser.close();
    throw new Error(
      'the harness never became ready: ' + errors.join(' | ') + ' (' + error.message + ')',
      { cause: error },
    );
  }

  return { page, errors, close: () => browser.close() };
}

// ----- R10 — the allowed colours, read back from the rendered tokens -----

// The F103 tokens of docs/design-system.md section 2. The allowed set is not
// these names: it is the computed colour of one probe element per token, so
// the comparison happens between browser serialisations.
export const DESIGN_TOKENS = [
  'bg',
  'card',
  'ink',
  'muted',
  'fill',
  'line',
  'acc',
  'acc-soft',
  'acc-ink',
  'on-acc',
  'f',
  'f-soft',
  'f-ink',
  'at',
  'at-soft',
  'at-ink',
  'good',
  'good-soft',
  'warn',
  'bad',
  'err-line',
  'err-bg',
  'err-ink',
];

export const TOKEN_PROBE = {
  tokens: DESIGN_TOKENS,

  // Appends one probe per token to the page and stores what they computed. A
  // token that does not resolve comes back in 'missing' instead of silently
  // widening the allowed set with an inherited colour.
  async install(page) {
    return page.evaluate((tokens) => {
      const host = document.createElement('div');
      host.setAttribute('data-token-probes', '');

      for (const token of tokens) {
        const probe = document.createElement('span');
        probe.style.color = 'var(--color-' + token + ')';
        host.appendChild(probe);
      }

      const shadowProbe = document.createElement('span');
      shadowProbe.style.boxShadow = 'var(--shadow-card)';
      host.appendChild(shadowProbe);
      document.body.appendChild(host);

      const root = getComputedStyle(document.documentElement);
      const missing = tokens.filter((token) => !root.getPropertyValue('--color-' + token).trim());
      const shadow = getComputedStyle(shadowProbe).boxShadow;

      const probes = [...host.children].slice(0, tokens.length);
      const colours = {};
      tokens.forEach((token, index) => {
        colours[token] = getComputedStyle(probes[index]).color;
      });

      window.__dsAllowed = {
        colours: Object.values(colours),
        shadowColours: shadow.match(/rgba?\([^)]*\)/g) ?? [],
      };

      return { missing, shadow, colours };
    }, DESIGN_TOKENS);
  },

  // Every colour the given elements (and their ::before / ::after) compute
  // that is neither a token nor transparent, as
  // { selector, index, property, value }.
  async violations(page, selectors) {
    return page.evaluate((selectors) => {
      const allowed = window.__dsAllowed;
      const transparent = new Set(['transparent', 'rgba(0, 0, 0, 0)']);
      const isAllowed = (value) => transparent.has(value) || allowed.colours.includes(value);
      const found = [];

      const check = (style, selector, index, part) => {
        const report = (property, value) => {
          if (!value || isAllowed(value)) return;
          if (property === 'box-shadow' && allowed.shadowColours.includes(value)) return;
          found.push({ selector, index, part, property, value });
        };

        report('color', style.color);
        report('background-color', style.backgroundColor);

        for (const side of ['top', 'right', 'bottom', 'left']) {
          const width = parseFloat(style.getPropertyValue('border-' + side + '-width'));
          if (width > 0) {
            report(
              'border-' + side + '-color',
              style.getPropertyValue('border-' + side + '-color'),
            );
          }
        }

        if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) {
          report('outline-color', style.outlineColor);
        }

        for (const colour of style.boxShadow.match(/rgba?\([^)]*\)/g) ?? []) {
          report('box-shadow', colour);
        }
      };

      for (const selector of selectors) {
        const elements = [...document.querySelectorAll(selector)];
        if (elements.length === 0) {
          found.push({
            selector,
            index: 0,
            part: 'element',
            property: 'element',
            value: 'not rendered',
          });
          continue;
        }

        elements.forEach((element, index) => {
          check(getComputedStyle(element), selector, index, 'element');

          for (const pseudo of ['::before', '::after']) {
            const style = getComputedStyle(element, pseudo);
            if (style.content === 'none') continue;
            check(style, selector, index, pseudo);
          }
        });
      }

      return found;
    }, selectors);
  },
};
