// The foundation of the redesign: the colour tokens of docs/design-system.md
// section 2 as CSS custom properties in both themes, exposed through the
// Tailwind @theme namespace, bridged onto the Cuaderno variables and onto the
// Material system colour roles — plus the contrast of the pairs those tokens
// are used in.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/withdrawal_stats_panel.test.mjs. The token values are READ from
// src/styles.css (never copied into this file for the contrast checks) and the
// ratios are computed with src/app/shared/utils/contrast.util.ts, imported
// straight from its TypeScript source with Node's type stripping.
//
//   node --test tests/design_tokens_theme.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const readSource = (relativePath) => readFileSync(resolve(FE_ROOT, relativePath), 'utf8');

// Loaded on demand so the baseline tests below also run against the styles
// the feature starts from.
const contrastUtil = () =>
  import(pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/contrast.util.ts')).href);

const stylesSource = readSource('src/styles.css');

// ----- Reading src/styles.css -----

// A comment is not a declaration, and this file has to tell them apart: the
// `@source` path contains the two characters that open a CSS comment, so the
// scan below only opens a comment outside a quoted string.
function stripComments(css) {
  let out = '';
  let quote = null;
  let i = 0;

  while (i < css.length) {
    const char = css[i];

    if (quote) {
      out += char;
      if (char === '\\') {
        out += css[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (char === quote) quote = null;
      i++;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      out += char;
      i++;
      continue;
    }

    if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      out += ' ';
      continue;
    }

    out += char;
    i++;
  }

  return out;
}

const styles = stripComments(stylesSource);

// The body between the brace that opens the rule and the one that closes it.
function bodyAfter(css, prelude) {
  const match = prelude.exec(css);
  assert.ok(match, `${prelude} is declared in src/styles.css`);
  const start = match.index + match[0].length;
  let depth = 1;
  let i = start;

  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
    i++;
  }

  assert.equal(depth, 0, `the block of ${prelude} is closed`);
  return css.slice(start, i - 1);
}

function declarations(body) {
  const found = new Map();
  let depth = 0;
  let current = '';

  const add = (text) => {
    const colon = text.indexOf(':');
    if (colon === -1) return;
    const name = text.slice(0, colon).trim();
    if (!name.startsWith('--')) return;
    found.set(name, text.slice(colon + 1).trim());
  };

  for (const char of body) {
    if (char === '{') depth++;
    if (char === '}') depth--;
    if (char === ';' && depth === 0) {
      add(current);
      current = '';
      continue;
    }
    current += char;
  }
  add(current);

  return found;
}

// Read on demand: the baseline tests below also run against the styles the
// feature starts from, where some of these blocks do not exist yet.
const themeBlock = () => declarations(bodyAfter(styles, /@theme\s*\{/));
const themeStaticBlock = () => declarations(bodyAfter(styles, /@theme\s+static\s*\{/));
const darkBlock = () => declarations(bodyAfter(styles, /\[data-theme='dark'\]\s*\{/));
const rootDeclarations = () =>
  new Map(
    [...styles.matchAll(/:root\s*\{/g)].flatMap((match) => {
      const body = bodyAfter(styles.slice(match.index), /^:root\s*\{/);
      return [...declarations(body)];
    }),
  );

// ----- P1 — the Tailwind v3 pins stay -----

const V3_COLOR_PINS = {
  '--color-red-100': '#fee2e2',
  '--color-red-200': '#fecaca',
  '--color-red-600': '#dc2626',
  '--color-red-700': '#b91c1c',
  '--color-amber-100': '#fef3c7',
  '--color-amber-200': '#fde68a',
  '--color-amber-600': '#d97706',
  '--color-amber-700': '#b45309',
  '--color-emerald-100': '#d1fae5',
  '--color-emerald-200': '#a7f3d0',
  '--color-emerald-600': '#059669',
  '--color-emerald-700': '#047857',
  '--color-teal-200': '#99f6e4',
  '--color-teal-700': '#0f766e',
  '--color-sky-200': '#bae6fd',
  '--color-sky-700': '#0369a1',
  '--color-indigo-200': '#c7d2fe',
  '--color-indigo-400': '#818cf8',
  '--color-indigo-600': '#4f46e5',
  '--color-indigo-700': '#4338ca',
  '--color-pink-200': '#fbcfe8',
  '--color-pink-600': '#db2777',
  '--color-slate-600': '#475569',
  '--color-gray-400': '#9ca3af',
  '--color-gray-500': '#6b7280',
  '--color-gray-600': '#4b5563',
};

const V3_LINE_HEIGHT_PINS = {
  '--text-xs--line-height': '1rem',
  '--text-sm--line-height': '1.25rem',
  '--text-base--line-height': '1.5rem',
  '--text-3xl--line-height': '2.25rem',
};

test('P1: the 26 Tailwind v3 palette pins keep their hex values', () => {
  const pins = themeBlock();
  assert.equal(Object.keys(V3_COLOR_PINS).length, 26);
  for (const [name, expected] of Object.entries(V3_COLOR_PINS)) {
    const declared = pins.get(name);
    assert.ok(declared, `${name} is pinned in @theme`);
    assert.equal(declared.toLowerCase(), expected, name);
  }
});

test('P1: the four line-height pins keep their v3 values', () => {
  const pins = themeBlock();
  for (const [name, expected] of Object.entries(V3_LINE_HEIGHT_PINS)) {
    assert.equal(pins.get(name), expected, name);
  }
});

// ----- R1 — the tokens of design-system section 2, in both themes -----

const BASE_TOKENS = {
  '--color-bg': 'bg',
  '--color-card': 'card',
  '--color-ink': 'ink',
  '--color-muted': 'muted',
  '--color-fill': 'fill',
  '--color-line': 'line',
  '--color-acc': 'acc',
  '--color-acc-soft': 'acc_soft',
  '--color-acc-ink': 'acc_ink',
  '--color-on-acc': 'on_acc',
};

const SEMANTIC_TOKENS = {
  '--color-f': 'F',
  '--color-f-soft': 'F_soft',
  '--color-f-ink': 'F_ink',
  '--color-at': 'AT',
  '--color-at-soft': 'AT_soft',
  '--color-at-ink': 'AT_ink',
  '--color-good': 'good',
  '--color-good-soft': 'good_soft',
  '--color-warn': 'warn',
  '--color-bad': 'bad',
  '--color-err-line': 'err_line',
  '--color-err-bg': 'err_bg',
  '--color-err-ink': 'err_ink',
};

// The brand panel of the login (docs/design-system.md section 2): the panel is
// not the accent in either theme.
const BRAND_PANEL_TOKENS = {
  '--color-brand-panel': 'brand_panel',
  '--color-on-brand-panel': 'on_brand_panel',
  '--color-on-brand-panel-2': 'on_brand_panel_2',
  '--color-brand-panel-line': 'brand_panel_line',
};

const LIGHT_TOKENS = {
  bg: '#F3F5F8',
  card: '#FFFFFF',
  ink: '#1A2433',
  muted: '#5B6676',
  fill: '#EBEFF4',
  line: '#E3E8EE',
  acc: '#2E5BD8',
  acc_soft: '#E4EBFC',
  acc_ink: '#1F45B5',
  on_acc: '#FFFFFF',
  brand_panel: '#2E5BD8',
  on_brand_panel: '#FFFFFF',
  on_brand_panel_2: '#DAE3FB',
  // R1 compares the declared value upper-cased; Prettier writes rgba() with
  // spaces and a leading zero.
  brand_panel_line: 'RGBA(255, 255, 255, 0.28)',
  F: '#D1453B',
  F_soft: '#FBE7E5',
  F_ink: '#A3261C',
  AT: '#BF8000',
  AT_soft: '#FCF1DA',
  AT_ink: '#7A4E00',
  good: '#1F7A55',
  good_soft: '#E3F2EA',
  warn: '#8A5A00',
  bad: '#B4321F',
  err_line: '#C4321F',
  err_bg: '#FCE9E7',
  err_ink: '#9B2216',
};

const DARK_TOKENS = {
  bg: '#151C26',
  card: '#1E2733',
  ink: '#E8EDF3',
  muted: '#9AA6B5',
  fill: '#283342',
  line: '#2C3746',
  acc: '#7096F7',
  acc_soft: '#243457',
  acc_ink: '#B9CCFB',
  on_acc: '#0F1A2E',
  brand_panel: '#1F3678',
  on_brand_panel: '#F1F4FA',
  on_brand_panel_2: '#B4C3EC',
  brand_panel_line: 'RGBA(255, 255, 255, 0.18)',
  F: '#D4463F',
  F_soft: '#3A2426',
  F_ink: '#F4B4AC',
  AT: '#C6922A',
  AT_soft: '#3A3020',
  AT_ink: '#E8C27A',
  good: '#5CC08E',
  good_soft: '#1F3A2E',
  warn: '#E8C27A',
  bad: '#F08A7C',
  err_line: '#E8705C',
  err_bg: '#3A1F1E',
  err_ink: '#F6B8AE',
};

const LIGHT_SHADOW = '0 1px 2px rgba(26,36,51,.05)';
const DARK_SHADOW = 'none';

// Whitespace and the leading zero of a decimal (`.05` / `0.05`) are not part
// of the value.
const normalize = (value) =>
  value
    .replace(/\s+/g, '')
    .toLowerCase()
    .replace(/(^|[^0-9])0\.([0-9])/g, '$1.$2');

const TOKEN_NAMES = { ...BASE_TOKENS, ...SEMANTIC_TOKENS, ...BRAND_PANEL_TOKENS };

test('R1 a/c: the light theme declares the ten base and the thirteen semantic tokens', () => {
  const light = themeStaticBlock();
  assert.equal(Object.keys(BASE_TOKENS).length, 10);
  assert.equal(Object.keys(SEMANTIC_TOKENS).length, 13);

  for (const [name, token] of Object.entries(TOKEN_NAMES)) {
    const declared = light.get(name);
    assert.ok(declared, `${name} is declared in @theme static`);
    assert.equal(declared.toUpperCase(), LIGHT_TOKENS[token], name);
  }
});

test('R1 b/d: the dark theme declares the same tokens with the hand-picked values', () => {
  const dark = darkBlock();

  for (const [name, token] of Object.entries(TOKEN_NAMES)) {
    const declared = dark.get(name);
    assert.ok(declared, `${name} is declared under [data-theme='dark']`);
    assert.equal(declared.toUpperCase(), DARK_TOKENS[token], name);
  }
});

test('R1 e: the card shadow is a soft one in light and none in dark', () => {
  assert.equal(normalize(themeStaticBlock().get('--shadow-card')), normalize(LIGHT_SHADOW));
  assert.equal(normalize(darkBlock().get('--shadow-card')), normalize(DARK_SHADOW));
});

test('R1 f: no token of the dark theme falls through to its light value', () => {
  const dark = darkBlock();
  const light = themeStaticBlock();

  for (const name of [...Object.keys(TOKEN_NAMES), '--shadow-card']) {
    assert.ok(dark.has(name), `${name} is declared in the dark block`);
    assert.notEqual(
      normalize(dark.get(name)),
      normalize(light.get(name)),
      `${name} is not the light value in the dark theme`,
    );
  }
});

// ----- R2 — the tokens are Tailwind utilities -----

test('R2 a: every token is declared in the @theme namespace', () => {
  const theme = themeStaticBlock();

  for (const name of Object.keys(TOKEN_NAMES)) {
    assert.ok(theme.has(name), `${name} is in @theme`);
  }
  assert.ok(theme.has('--shadow-card'), '--shadow-card is in @theme');
});

test('R2 c: the sans family of the theme is IBM Plex Sans', () => {
  assert.equal(themeStaticBlock().get('--font-sans'), "'IBM Plex Sans', sans-serif");
});

// ----- R2 b — the tokens survive the Tailwind build -----

test('R2 b: the compiled CSS declares every token of R1', async () => {
  const [{ default: postcss }, { default: tailwind }] = await Promise.all([
    import('postcss'),
    import('@tailwindcss/postcss'),
  ]);

  const compiled = await postcss([tailwind()]).process(stylesSource, {
    from: resolve(FE_ROOT, 'src/styles.css'),
  });

  for (const name of [...Object.keys(TOKEN_NAMES), '--shadow-card', '--font-sans']) {
    assert.match(compiled.css, new RegExp(`${name}:`), `${name} is emitted by the build`);
  }
});

// ----- R4 — WCAG AA on the pairs the tokens are used in -----

const { contrastRatio, THEME_SURFACES } = await contrastUtil();

const TEXT_PAIRS = [
  ['--color-ink', '--color-bg'],
  ['--color-ink', '--color-card'],
  ['--color-ink', '--color-fill'],
  ['--color-muted', '--color-bg'],
  ['--color-muted', '--color-card'],
  ['--color-muted', '--color-fill'],
  ['--color-acc', '--color-card'],
  ['--color-acc', '--color-bg'],
  ['--color-acc-ink', '--color-acc-soft'],
  ['--color-acc-ink', '--color-card'],
  ['--color-on-acc', '--color-acc'],
  ['--color-f-ink', '--color-f-soft'],
  ['--color-f-ink', '--color-card'],
  ['--color-at-ink', '--color-at-soft'],
  ['--color-at-ink', '--color-card'],
  ['--color-good', '--color-good-soft'],
  ['--color-good', '--color-card'],
  ['--color-warn', '--color-card'],
  ['--color-warn', '--color-bg'],
  ['--color-bad', '--color-card'],
  ['--color-bad', '--color-bg'],
  ['--color-err-ink', '--color-err-bg'],
];

const GRAPHIC_PAIRS = [
  ['--color-f', '--color-card'],
  ['--color-f', '--color-bg'],
  ['--color-at', '--color-card'],
  ['--color-at', '--color-bg'],
  ['--color-acc', '--color-card'],
  ['--color-err-line', '--color-fill'],
  ['--color-good', '--color-card'],
];

// The values come from src/styles.css; a token that is not declared there
// stops the test naming it instead of letting the pair pass silently.
function pairRatio(block, [foreground, background]) {
  const front = block.get(foreground);
  const back = block.get(background);

  assert.ok(
    front,
    `${foreground} is declared in src/styles.css (pair ${foreground}/${background})`,
  );
  assert.ok(back, `${background} is declared in src/styles.css (pair ${foreground}/${background})`);

  return contrastRatio(front, back);
}

const THEMES = [
  ['light', themeStaticBlock],
  ['dark', darkBlock],
];

for (const [label, readBlock] of THEMES) {
  test(`R4 a/b: the 22 text pairs reach 4.5:1 in ${label}`, () => {
    const block = readBlock();
    assert.equal(TEXT_PAIRS.length, 22);

    for (const pair of TEXT_PAIRS) {
      const ratio = pairRatio(block, pair);
      assert.ok(
        ratio >= 4.5,
        `${pair[0]} on ${pair[1]} in ${label}: ${ratio.toFixed(2)}:1 is under 4.5:1`,
      );
    }
  });

  test(`R4 c/d: the 7 graphic pairs reach 3:1 in ${label}`, () => {
    const block = readBlock();
    assert.equal(GRAPHIC_PAIRS.length, 7);

    for (const pair of GRAPHIC_PAIRS) {
      const ratio = pairRatio(block, pair);
      assert.ok(
        ratio >= 3,
        `${pair[0]} on ${pair[1]} in ${label}: ${ratio.toFixed(2)}:1 is under 3:1`,
      );
    }
  });
}

// F79 — the brand panel of the login.
//
// `brand_panel_line` is an rgba() token, so contrastRatio (hex only) cannot
// measure it; the two text pairs are measured here. Both are 14px-or-larger
// body text, so both have to clear AA (4.5:1) in every theme. The light
// `on_brand_panel_2` was moved from the canvas value (`#D6E0FA`, 4.41:1) to
// `#DAE3FB` (4.54:1) to reach that bar; docs/design-system.md section 2
// records the measured figures.
for (const [label, readBlock] of THEMES) {
  test(`F79: the brand panel text pairs reach their bar in ${label}`, () => {
    const block = readBlock();
    assert.ok(
      pairRatio(block, ['--color-on-brand-panel', '--color-brand-panel']) >= 4.5,
      `on_brand_panel on brand_panel in ${label} is under 4.5:1`,
    );
    assert.ok(
      pairRatio(block, ['--color-on-brand-panel-2', '--color-brand-panel']) >= 4.5,
      `on_brand_panel_2 on brand_panel in ${label} is under 4.5:1`,
    );
  });
}

test('R4 e: a pair whose token is missing from styles.css fails naming the token', () => {
  const withoutWarn = new Map(themeStaticBlock());
  withoutWarn.delete('--color-warn');

  assert.throws(
    () => pairRatio(withoutWarn, ['--color-warn', '--color-card']),
    /--color-warn is declared in src\/styles\.css/,
  );

  const withoutCard = new Map(themeStaticBlock());
  withoutCard.delete('--color-card');

  assert.throws(
    () => pairRatio(withoutCard, ['--color-ink', '--color-card']),
    /--color-card is declared in src\/styles\.css/,
  );
});

// ----- The guard and the stylesheet cannot drift -----

test('THEME_SURFACES equals the card and bg of both themes in src/styles.css', () => {
  const light = themeStaticBlock();
  const dark = darkBlock();

  assert.equal(light.get('--color-card').toUpperCase(), THEME_SURFACES.light.card);
  assert.equal(light.get('--color-bg').toUpperCase(), THEME_SURFACES.light.bg);
  assert.equal(dark.get('--color-card').toUpperCase(), THEME_SURFACES.dark.card);
  assert.equal(dark.get('--color-bg').toUpperCase(), THEME_SURFACES.dark.bg);
});

// ----- R8 — the Cuaderno variables are aliases of the new tokens -----

const CUADERNO_BRIDGE = {
  '--page-bg': '--color-bg',
  '--paper': '--color-card',
  '--paper-deep': '--color-fill',
  '--ink': '--color-ink',
  '--ink-soft': '--color-ink',
  '--muted': '--color-muted',
  '--muted-strong': '--color-muted',
  '--border': '--color-line',
  '--border-soft': '--color-line',
  '--stripe': '--color-err-line',
  '--accent': '--color-acc',
  '--accent-2': '--color-acc',
  '--accent-soft': '--color-acc-soft',
  '--invalid-border-soft': '--color-err-bg',
};

test('R8 a–k: every Cuaderno variable is an alias of a token, in a single root block', () => {
  const root = rootDeclarations();

  for (const [name, token] of Object.entries(CUADERNO_BRIDGE)) {
    assert.equal(root.get(name), `var(${token})`, name);
  }
});

test('R8 l: the dark block redeclares none of the Cuaderno variables', () => {
  const dark = darkBlock();

  for (const name of Object.keys(CUADERNO_BRIDGE)) {
    assert.equal(dark.has(name), false, `${name} is not redeclared under [data-theme='dark']`);
  }
});

test('R8 m: the Cuaderno accent is a root alias, never a value of its own', () => {
  const root = rootDeclarations();

  for (const name of ['--accent', '--accent-2']) {
    assert.match(root.get(name), /^var\(--color-[a-z-]+\)$/, name);
  }
});

// ----- R7 — the Material system colour roles follow the tokens -----

const MAT_SYS_ROLES = {
  '--mat-sys-primary': '--color-acc',
  '--mat-sys-surface-tint': '--color-acc',
  '--mat-sys-on-primary': '--color-on-acc',
  '--mat-sys-primary-container': '--color-acc-soft',
  '--mat-sys-secondary-container': '--color-acc-soft',
  '--mat-sys-on-primary-container': '--color-acc-ink',
  '--mat-sys-on-secondary-container': '--color-acc-ink',
  '--mat-sys-background': '--color-bg',
  '--mat-sys-surface': '--color-card',
  '--mat-sys-surface-container-lowest': '--color-card',
  '--mat-sys-surface-container-low': '--color-card',
  '--mat-sys-surface-container': '--color-card',
  '--mat-sys-surface-container-high': '--color-fill',
  '--mat-sys-surface-container-highest': '--color-fill',
  '--mat-sys-surface-variant': '--color-fill',
  '--mat-sys-on-background': '--color-ink',
  '--mat-sys-on-surface': '--color-ink',
  '--mat-sys-inverse-surface': '--color-ink',
  '--mat-sys-on-surface-variant': '--color-muted',
  '--mat-sys-outline': '--color-muted',
  '--mat-sys-outline-variant': '--color-line',
  '--mat-sys-inverse-on-surface': '--color-bg',
  '--mat-sys-error': '--color-bad',
  '--mat-sys-on-error': '--color-card',
  '--mat-sys-error-container': '--color-err-bg',
  '--mat-sys-on-error-container': '--color-err-ink',
};

test('R7 a–n: every Material colour role points at a token', () => {
  const root = rootDeclarations();

  for (const [role, token] of Object.entries(MAT_SYS_ROLES)) {
    assert.equal(root.get(role), `var(${token})`, role);
  }
});

test('R7 o: every Material colour role is declared once, on the root, as a var()', () => {
  const blocks = [...styles.matchAll(/:root\s*\{/g)].map((match) =>
    declarations(bodyAfter(styles.slice(match.index), /^:root\s*\{/)),
  );
  const dark = darkBlock();

  for (const role of Object.keys(MAT_SYS_ROLES)) {
    const owners = blocks.filter((block) => block.has(role));
    assert.equal(owners.length, 1, `${role} is declared by exactly one :root block`);
    assert.match(owners[0].get(role), /^var\(--color-[a-z-]+\)$/, `${role} is a var()`);
    assert.doesNotMatch(owners[0].get(role), /#/, `${role} carries no hex value`);
    assert.equal(dark.has(role), false, `${role} is not redeclared for the dark theme`);
  }
});
