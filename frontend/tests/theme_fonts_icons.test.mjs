// The theme switch, the institution accent behind its contrast guard, the
// fonts and the icons — the parts of the foundation that are not plain CSS
// token tables (those live in tests/design_tokens_theme.test.mjs).
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/withdrawal_stats_panel.test.mjs. The pure helpers are imported
// straight from their TypeScript source with Node's type stripping; the
// components, the stylesheet and index.html are read as text and asserted on
// what they do.
//
//   node --test tests/theme_fonts_icons.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const readSource = (relativePath) => readFileSync(resolve(FE_ROOT, relativePath), 'utf8');

const {
  AA_GRAPHIC,
  AA_TEXT,
  ON_ACCENT_DARK,
  ON_ACCENT_LIGHT,
  THEME_SURFACES,
  applyInstitutionAccent,
  contrastRatio,
  parseHexColor,
  pickOnAccent,
  relativeLuminance,
  resolveInstitutionAccent,
} = await import(pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/contrast.util.ts')).href);

// ----- Reading the sources -----

// Comments are not declarations: the font and icon checks below look at what
// the code says, not at what a comment remembers of the old fonts.
function stripComments(source) {
  let out = '';
  let quote = null;
  let i = 0;

  while (i < source.length) {
    const char = source[i];

    if (quote) {
      out += char;
      if (char === '\\') {
        out += source[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (char === quote) quote = null;
      i++;
      continue;
    }

    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      out += char;
      i++;
      continue;
    }

    if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      out += ' ';
      continue;
    }

    if (char === '<' && source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      i = end === -1 ? source.length : end + 3;
      out += ' ';
      continue;
    }

    // A `//` opens a comment unless it is the scheme separator of a URL.
    if (char === '/' && source[i + 1] === '/' && source[i - 1] !== ':') {
      const end = source.indexOf('\n', i);
      i = end === -1 ? source.length : end;
      continue;
    }

    out += char;
    i++;
  }

  return out;
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.css', '.html']);

function walkSources(dir = resolve(FE_ROOT, 'src')) {
  const files = [];

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...walkSources(full));
      continue;
    }
    const extension = entry.slice(entry.lastIndexOf('.'));
    if (SOURCE_EXTENSIONS.has(extension)) files.push(full);
  }

  return files.sort();
}

const sourceFiles = walkSources();
const sources = new Map(
  sourceFiles.map((file) => [
    relative(FE_ROOT, file).split('\\').join('/'),
    stripComments(readFileSync(file, 'utf8')),
  ]),
);

// A stand-in for the inline style of <html>: it records what is written.
function fakeStyle() {
  const props = new Map();
  return {
    props,
    setProperty(name, value) {
      props.set(name, value);
    },
    removeProperty(name) {
      props.delete(name);
      return '';
    },
  };
}

const sourceOf = (relativePath) => {
  const source = sources.get(relativePath);
  assert.ok(source, `${relativePath} exists under src/`);
  return source;
};

// ----- P2 — the Cuaderno pieces stay in place -----

const CUADERNO_COMPONENTS = [
  {
    name: 'chapter-header',
    file: 'src/app/shared/components/chapter-header/chapter-header.component.ts',
    selector: 'app-chapter-header',
  },
  {
    name: 'seal-avatar',
    file: 'src/app/shared/components/seal-avatar/seal-avatar.component.ts',
    selector: 'app-seal-avatar',
  },
];

const CUADERNO_RULES = [
  { name: '.stamp', pattern: /\.stamp\s*\{/, usage: /class="[^"]*\bstamp\b/ },
  { name: '.ledger-card', pattern: /\.ledger-card\s*\{/, usage: /class="[^"]*\bledger-card\b/ },
];

test('P2: the Cuaderno components still exist', () => {
  for (const { name, file, selector } of CUADERNO_COMPONENTS) {
    assert.ok(existsSync(resolve(FE_ROOT, file)), `${name} is still in the tree`);
    const source = sourceOf(file);
    assert.match(source, new RegExp(`selector: '${selector}'`), `${name} still has its selector`);
  }
});

test('P2: the Cuaderno components are still used by a consumer', () => {
  for (const { name, file, selector } of CUADERNO_COMPONENTS) {
    const consumers = [...sources].filter(
      ([path, source]) => path !== file && source.includes(`<${selector}`),
    );
    assert.ok(consumers.length > 0, `${name} is still rendered by at least one screen`);
  }
});

test('P2: the .stamp and .ledger-card rules still exist and are still used', () => {
  const styles = sourceOf('src/styles.css');

  for (const { name, pattern, usage } of CUADERNO_RULES) {
    assert.match(styles, pattern, `${name} is still declared in src/styles.css`);
    const consumers = [...sources].filter(
      ([path, source]) => path !== 'src/styles.css' && usage.test(source),
    );
    assert.ok(consumers.length > 0, `${name} is still applied by at least one template`);
  }
});

// ----- R9 — the institution accent behind its contrast guard -----

// The two candidates for the text that sits on the accent, and the two
// thresholds of the guard.
test('R9: the guard knows its candidates and its thresholds', () => {
  assert.equal(ON_ACCENT_LIGHT, '#FFFFFF');
  assert.equal(ON_ACCENT_DARK, '#0F1A2E');
  assert.equal(AA_TEXT, 4.5);
  assert.equal(AA_GRAPHIC, 3);
});

test('R9: the surfaces of the guard are the card and the bg of each theme', () => {
  assert.deepEqual(THEME_SURFACES, {
    light: { card: '#FFFFFF', bg: '#F3F5F8' },
    dark: { card: '#1E2733', bg: '#151C26' },
  });
});

test('the contrast of white on black is 21:1', () => {
  assert.equal(contrastRatio('#FFFFFF', '#000000'), 21);
  assert.equal(contrastRatio('#000000', '#FFFFFF'), 21);
  assert.equal(contrastRatio('#ffffff', '#000'), 21);
});

test('the luminance follows WCAG 2.1', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#FFFFFF'), 1);
  // 0x80/255 = 0.50196 -> linear 0.21586 -> luminance 0.21586
  assert.ok(Math.abs(relativeLuminance('#808080') - 0.21586050011389926) < 1e-9);
});

const parseCases = [
  { value: '#abc', expected: '#AABBCC' },
  { value: '#ABC', expected: '#AABBCC' },
  { value: '#1e3a8a', expected: '#1E3A8A' },
  { value: '#1E3A8A', expected: '#1E3A8A' },
  { value: 'red', expected: null },
  { value: '#12', expected: null },
  { value: '#GGGGGG', expected: null },
  { value: '#12345', expected: null },
  { value: '', expected: null },
  { value: null, expected: null },
  { value: undefined, expected: null },
];

for (const { value, expected } of parseCases) {
  test(`a colour that is not a hex is not a colour: ${JSON.stringify(value)}`, () => {
    assert.equal(parseHexColor(value), expected);
  });
}

const onAccentCases = [
  { accent: '#1E3A8A', expected: '#FFFFFF' },
  { accent: '#FACC15', expected: '#0F1A2E' },
  { accent: '#E11D48', expected: '#FFFFFF' },
  { accent: '#777777', expected: null },
];

for (const { accent, expected } of onAccentCases) {
  test(`the text on ${accent} is the candidate that reaches AA, or nothing`, () => {
    assert.equal(pickOnAccent(accent), expected);
  });
}

// The ratio the spec lists for each case, checked against the computation.
function assertRatio(actual, expected, label) {
  assert.ok(
    Math.abs(actual - expected) < 0.01,
    `${label}: expected about ${expected}, computed ${actual.toFixed(2)}`,
  );
}

const PRIMARY_CASES = [
  { case: 'a', theme: 'light', primary: '#1E3A8A', acc: '#1E3A8A', onAcc: '#FFFFFF' },
  { case: 'b', theme: 'dark', primary: '#1E3A8A', acc: null, onAcc: null },
  { case: 'c', theme: 'light', primary: '#FACC15', acc: null, onAcc: null },
  { case: 'd', theme: 'dark', primary: '#FACC15', acc: '#FACC15', onAcc: '#0F1A2E' },
  { case: 'e', theme: 'light', primary: '#E11D48', acc: '#E11D48', onAcc: '#FFFFFF' },
  { case: 'e', theme: 'dark', primary: '#E11D48', acc: '#E11D48', onAcc: '#FFFFFF' },
  { case: 'f', theme: 'light', primary: '#777777', acc: null, onAcc: null },
  { case: 'f', theme: 'dark', primary: '#777777', acc: null, onAcc: null },
  { case: 'g', theme: 'light', primary: null, acc: null, onAcc: null },
  { case: 'g', theme: 'dark', primary: null, acc: null, onAcc: null },
  { case: 'h', theme: 'light', primary: 'red', acc: null, onAcc: null },
  { case: 'h', theme: 'dark', primary: 'red', acc: null, onAcc: null },
  { case: 'h', theme: 'light', primary: '#12', acc: null, onAcc: null },
  { case: 'h', theme: 'dark', primary: '#12', acc: null, onAcc: null },
  { case: 'h', theme: 'light', primary: '#GGGGGG', acc: null, onAcc: null },
  { case: 'h', theme: 'dark', primary: '#GGGGGG', acc: null, onAcc: null },
  { case: 'i', theme: 'light', primary: '#abc', acc: null, onAcc: null },
  { case: 'j', theme: 'dark', primary: '#abc', acc: '#AABBCC', onAcc: '#0F1A2E' },
];

for (const { case: id, theme, primary, acc, onAcc } of PRIMARY_CASES) {
  test(`R9 ${id} (${theme}, ${String(primary)}): the accent is ${acc ?? 'removed'}`, () => {
    const resolved = resolveInstitutionAccent(primary, null, theme);

    if (acc === null) {
      assert.equal(resolved, null);
    } else {
      assert.deepEqual(resolved, { acc, onAcc, accent2: null });
    }

    const style = fakeStyle();
    applyInstitutionAccent(style, primary, null, theme);
    assert.equal(style.props.get('--color-acc') ?? null, acc);
    assert.equal(style.props.get('--color-on-acc') ?? null, onAcc);
    assert.equal(style.props.get('--accent-2') ?? null, null);
  });
}

const SECONDARY_CASES = [
  { case: 'l', theme: 'light', primary: '#1E3A8A', secondary: '#7C3AED', accent2: '#7C3AED' },
  { case: 'm', theme: 'light', primary: '#1E3A8A', secondary: '#8B5CF6', accent2: null },
  { case: 'n', theme: 'light', primary: '#1E3A8A', secondary: '#A78BFA', accent2: null },
  { case: 'o', theme: 'dark', primary: '#FACC15', secondary: '#A78BFA', accent2: '#A78BFA' },
  { case: 'p', theme: 'dark', primary: '#1E3A8A', secondary: '#7C3AED', accent2: null },
  { case: 'q', theme: 'light', primary: '#1E3A8A', secondary: null, accent2: null },
  { case: 'q', theme: 'light', primary: '#1E3A8A', secondary: 'violet', accent2: null },
  { case: 'q', theme: 'light', primary: '#1E3A8A', secondary: '#12', accent2: null },
];

for (const { case: id, theme, primary, secondary, accent2 } of SECONDARY_CASES) {
  test(`R9 ${id} (${theme}): the end of the gradient is ${accent2 ?? 'removed'}`, () => {
    const resolved = resolveInstitutionAccent(primary, secondary, theme);
    const style = fakeStyle();
    applyInstitutionAccent(style, primary, secondary, theme);

    assert.equal(style.props.get('--accent-2') ?? null, accent2);

    if (resolved) {
      assert.equal(resolved.accent2, accent2);
    }
  });
}

test('R9 s: the guard never writes the Cuaderno --accent variable', () => {
  const style = fakeStyle();

  applyInstitutionAccent(style, '#1E3A8A', '#7C3AED', 'light');
  applyInstitutionAccent(style, '#FACC15', '#A78BFA', 'dark');
  applyInstitutionAccent(style, null, null, 'light');

  assert.equal(style.props.has('--accent'), false);
});

test('R9: the ratios of the table are the computed ones', () => {
  const light = THEME_SURFACES.light;
  const dark = THEME_SURFACES.dark;

  // Case a / b — #1E3A8A.
  assertRatio(contrastRatio('#FFFFFF', '#1E3A8A'), 10.36, 'a: on-accent');
  assertRatio(contrastRatio('#1E3A8A', light.card), 10.36, 'a: card');
  assertRatio(contrastRatio('#1E3A8A', light.bg), 9.48, 'a: bg');
  assertRatio(contrastRatio('#1E3A8A', dark.card), 1.46, 'b: card');
  assertRatio(contrastRatio('#1E3A8A', dark.bg), 1.65, 'b: bg');

  // Case c / d — #FACC15.
  assertRatio(contrastRatio('#0F1A2E', '#FACC15'), 11.36, 'c: on-accent');
  assertRatio(contrastRatio('#FACC15', light.card), 1.53, 'c: card');
  assertRatio(contrastRatio('#FACC15', light.bg), 1.4, 'c: bg');
  assertRatio(contrastRatio('#FACC15', dark.card), 9.84, 'd: card');
  assertRatio(contrastRatio('#FACC15', dark.bg), 11.19, 'd: bg');

  // Case e — #E11D48.
  assertRatio(contrastRatio('#FFFFFF', '#E11D48'), 4.7, 'e: on-accent');
  assertRatio(contrastRatio('#E11D48', light.card), 4.7, 'e: light card');
  assertRatio(contrastRatio('#E11D48', light.bg), 4.3, 'e: light bg');
  assertRatio(contrastRatio('#E11D48', dark.card), 3.21, 'e: dark card');
  assertRatio(contrastRatio('#E11D48', dark.bg), 3.65, 'e: dark bg');

  // Case f — #777777.
  assertRatio(contrastRatio('#FFFFFF', '#777777'), 4.48, 'f: white');
  assertRatio(contrastRatio('#0F1A2E', '#777777'), 3.88, 'f: dark');

  // Case i / j — #abc.
  assertRatio(contrastRatio('#0F1A2E', '#AABBCC'), 8.85, 'i: on-accent');
  assertRatio(contrastRatio('#AABBCC', light.card), 1.96, 'i: card');
  assertRatio(contrastRatio('#AABBCC', light.bg), 1.8, 'i: bg');
  assertRatio(contrastRatio('#AABBCC', dark.card), 7.67, 'j: card');
  assertRatio(contrastRatio('#AABBCC', dark.bg), 8.72, 'j: bg');

  // Secondary cases — the on-accent chosen for the primary, on the secondary.
  assertRatio(contrastRatio('#FFFFFF', '#7C3AED'), 5.7, 'l');
  assertRatio(contrastRatio('#FFFFFF', '#8B5CF6'), 4.23, 'm');
  assertRatio(contrastRatio('#FFFFFF', '#A78BFA'), 2.72, 'n');
  assertRatio(contrastRatio('#0F1A2E', '#A78BFA'), 6.39, 'o');
});

// ----- R3 — the theme is selected by data-theme -----

const { THEME_STORAGE_KEY, applyThemeAttribute } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/theme.util.ts')).href
);

const inlineScript = () => {
  const html = readSource('src/index.html');
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, 'index.html has its inline script');
  return match[1];
};

// The script of index.html runs before the bundle, so it cannot import the
// util: it is executed here with fake globals, the way the browser would.
function runIndexScript(stored) {
  const attributes = new Map();
  const sandbox = {
    document: {
      documentElement: {
        setAttribute: (name, value) => attributes.set(name, value),
      },
    },
    localStorage: {
      getItem: (key) => (key === 'darkMode' ? (stored ?? null) : null),
    },
  };

  vm.runInNewContext(inlineScript(), sandbox);
  return attributes.get('data-theme');
}

test("R3 a: darkMode 'true' at load sets data-theme='dark' before Angular boots", () => {
  assert.equal(runIndexScript('true'), 'dark');
});

test("R3 b: darkMode 'false' or absent at load sets data-theme='light'", () => {
  assert.equal(runIndexScript('false'), 'light');
  assert.equal(runIndexScript(undefined), 'light');
});

test('R3: the inline script of index.html sets the attribute, never a class', () => {
  assert.match(inlineScript(), /setAttribute\(\s*'data-theme'/);
  assert.doesNotMatch(inlineScript(), /classList/);
});

test('R3 c/d: applyThemeAttribute writes the theme on the root', () => {
  const attributes = new Map();
  const element = { setAttribute: (name, value) => attributes.set(name, value) };

  applyThemeAttribute(element, true);
  assert.equal(attributes.get('data-theme'), 'dark');

  applyThemeAttribute(element, false);
  assert.equal(attributes.get('data-theme'), 'light');
});

test('P3: the preference is still stored under the darkMode key', () => {
  assert.equal(THEME_STORAGE_KEY, 'darkMode');
});

test('R3 e: nothing in src/ selects the theme with a dark class', () => {
  for (const [path, source] of sources) {
    assert.doesNotMatch(source, /html\.dark/, `${path} has no html.dark selector`);
    assert.doesNotMatch(
      source,
      /classList[^;]*['"`]dark['"`]/,
      `${path} does not toggle a dark class`,
    );
  }
});

test("R3 f: the Tailwind dark: variant is defined on [data-theme='dark']", () => {
  const styles = sourceOf('src/styles.css');

  assert.match(styles, /@custom-variant\s+dark\s*\(/);
  const variant = styles.slice(styles.indexOf('@custom-variant'));
  assert.match(variant, /\[data-theme='dark'\]/);
});

// ----- R9 k/r — the toggle re-runs the guard -----

// The Angular service cannot be imported here (its decorators are not erasable
// syntax), so the re-evaluation is asserted the way design.md allows as a
// fallback: the source of the service says apply() calls refreshAccent(), and
// the guard itself is run in the light → dark → light sequence the toggle
// produces, with the institution values it was given the first time.
const themeServiceSource = stripComments(readSource('src/app/core/services/theme.service.ts'));

test('R9 k: the toggle re-evaluates the accent without a new institution change', () => {
  assert.match(themeServiceSource, /private apply\(dark: boolean\): void \{/);
  const apply = themeServiceSource.slice(
    themeServiceSource.indexOf('private apply(dark: boolean)'),
    themeServiceSource.indexOf('private refreshAccent()'),
  );
  assert.match(apply, /applyThemeAttribute\(document\.documentElement, dark\)/);
  assert.match(apply, /this\.refreshAccent\(\)/);

  const style = fakeStyle();
  applyInstitutionAccent(style, '#1E3A8A', null, 'light');
  assert.equal(style.props.get('--color-acc'), '#1E3A8A');
  assert.equal(style.props.get('--color-on-acc'), '#FFFFFF');

  applyInstitutionAccent(style, '#1E3A8A', null, 'dark');
  assert.equal(style.props.get('--color-acc') ?? null, null);
  assert.equal(style.props.get('--color-on-acc') ?? null, null);

  applyInstitutionAccent(style, '#1E3A8A', null, 'light');
  assert.equal(style.props.get('--color-acc'), '#1E3A8A');
  assert.equal(style.props.get('--color-on-acc'), '#FFFFFF');
});

test('R9 r: the toggle re-evaluates the end of the gradient', () => {
  const style = fakeStyle();

  applyInstitutionAccent(style, '#1E3A8A', '#7C3AED', 'light');
  assert.equal(style.props.get('--accent-2'), '#7C3AED');

  applyInstitutionAccent(style, '#1E3A8A', '#7C3AED', 'dark');
  assert.equal(style.props.get('--accent-2') ?? null, null);

  applyInstitutionAccent(style, '#1E3A8A', '#7C3AED', 'light');
  assert.equal(style.props.get('--accent-2'), '#7C3AED');
});

test('R9: the service keeps both institution colours and passes them to the guard', () => {
  assert.match(themeServiceSource, /private institutionPrimary: string \| null = null;/);
  assert.match(themeServiceSource, /private institutionSecondary: string \| null = null;/);

  const applyInstitutionColors = themeServiceSource.slice(
    themeServiceSource.indexOf('applyInstitutionColors('),
    themeServiceSource.indexOf('private apply(dark: boolean)'),
  );
  assert.match(applyInstitutionColors, /this\.institutionPrimary = primary;/);
  assert.match(applyInstitutionColors, /this\.institutionSecondary = secondary;/);
  assert.match(applyInstitutionColors, /this\.refreshAccent\(\)/);

  const refreshAccent = themeServiceSource.slice(
    themeServiceSource.indexOf('private refreshAccent()'),
  );
  assert.match(refreshAccent, /applyInstitutionAccent\(/);
  assert.match(refreshAccent, /this\.institutionPrimary/);
  assert.match(refreshAccent, /this\.institutionSecondary/);
  assert.match(refreshAccent, /this\._dark\(\) \? 'dark' : 'light'/);
});

test('R8 m / R9 s: the service never writes the Cuaderno --accent variable', () => {
  assert.doesNotMatch(themeServiceSource, /'--accent'/);
  assert.doesNotMatch(themeServiceSource, /setProperty\(\s*'--accent'/);
});

test('R3 c/d and P3: the toggle stores the choice under darkMode', () => {
  assert.match(themeServiceSource, /localStorage\.getItem\(THEME_STORAGE_KEY\) === 'true'/);
  assert.match(themeServiceSource, /localStorage\.setItem\(THEME_STORAGE_KEY, String\(next\)\)/);
  assert.match(themeServiceSource, /this\._dark\.set\(next\);/);

  const toggle = themeServiceSource.slice(
    themeServiceSource.indexOf('toggle(): void'),
    themeServiceSource.indexOf('private apply(dark: boolean)'),
  );
  assert.ok(
    toggle.indexOf('this._dark.set(next)') < toggle.indexOf('this.apply(next)'),
    'the signal is updated before the guard reads the theme',
  );
});

// ----- R5 — IBM Plex Sans, from the bundle -----

const packageJson = JSON.parse(readSource('package.json'));
const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };

// A declaration of a family: `font-family:`, the `font:` shorthand and the
// Material `--*-font:` tokens. The value ends at the next `;` or `}`.
const FONT_DECLARATIONS = [
  /(^|[;{\s])font-family\s*:\s*([^;}]+)/g,
  /(^|[;{\s])font\s*:\s*([^;}]+)/g,
  /--[\w-]*font\s*:\s*([^;}]+)/g,
];

test('R5 a: the stylesheet imports IBM Plex Sans in four weights and no other family', () => {
  const styles = sourceOf('src/styles.css');

  for (const weight of [400, 500, 600, 700]) {
    assert.match(styles, new RegExp(`@import '@fontsource/ibm-plex-sans/${weight}\\.css';`));
  }
  assert.doesNotMatch(styles, /@fontsource\/(nunito|inter)/);
});

test('R5 b: no font declaration in src/ names Nunito or Inter', () => {
  for (const [path, source] of sources) {
    for (const pattern of FONT_DECLARATIONS) {
      for (const match of source.matchAll(pattern)) {
        const value = match[match.length - 1];
        assert.doesNotMatch(value, /Nunito|Inter/, `${path} declares "${match[0].trim()}"`);
      }
    }
  }
});

test('R5 c: the body uses the family of the theme', () => {
  const styles = sourceOf('src/styles.css');
  const bodyRules = [...styles.matchAll(/(^|[}\s,])body\s*\{([^}]*)\}/g)].map((match) => match[2]);

  assert.ok(
    bodyRules.some((rule) => /font-family:\s*var\(--font-sans\)/.test(rule)),
    'a body rule declares font-family: var(--font-sans)',
  );
});

test('R5 d: package.json depends on IBM Plex Sans and on neither old family', () => {
  assert.ok(dependencies['@fontsource/ibm-plex-sans'], '@fontsource/ibm-plex-sans is installed');
  assert.equal(dependencies['@fontsource/inter'], undefined);
  assert.equal(dependencies['@fontsource/nunito'], undefined);
});

test('R5 e: no font is fetched from a CDN', () => {
  for (const [path, source] of sources) {
    assert.doesNotMatch(source, /fonts\.googleapis\.com|fonts\.gstatic\.com/, path);
  }
});

// ----- R6 — Material Symbols Rounded, from the bundle -----

const symbolsNameList = () => {
  const path = resolve(FE_ROOT, 'node_modules/material-symbols/index.d.ts');
  assert.ok(existsSync(path), 'the material-symbols package is installed');
  const declared = readFileSync(path, 'utf8');
  return new Set([...declared.matchAll(/"([a-z0-9_]+)"/g)].map((match) => match[1]));
};

test('R6 a: the stylesheet imports Material Symbols Rounded and no Material Icons', () => {
  const styles = sourceOf('src/styles.css');

  assert.match(styles, /@import 'material-symbols\/rounded\.css';/);
  assert.doesNotMatch(styles, /material-icons\//);
});

test('R6 b: the default font set of mat-icon is Material Symbols Rounded', () => {
  const main = sourceOf('src/main.ts');

  assert.match(main, /setDefaultFontSetClass\('material-symbols-rounded'\)/);
});

test('R6 c: no source asks for the old icon class', () => {
  for (const [path, source] of sources) {
    assert.doesNotMatch(source, /material-icons-round/, path);
  }
});

test('R6 d: the icons are unfilled at weight 400, and .icon-filled fills them', () => {
  const styles = sourceOf('src/styles.css');
  const base = styles.slice(
    styles.indexOf('.material-symbols-rounded {'),
    styles.indexOf('}', styles.indexOf('.material-symbols-rounded {')),
  );
  const filled = styles.slice(
    styles.indexOf('.material-symbols-rounded.icon-filled {'),
    styles.indexOf('}', styles.indexOf('.material-symbols-rounded.icon-filled {')),
  );

  assert.match(base, /font-variation-settings:\s*'FILL' 0,\s*'wght' 400,\s*'GRAD' 0,\s*'opsz' 24;/);
  assert.match(
    filled,
    /font-variation-settings:\s*'FILL' 1,\s*'wght' 400,\s*'GRAD' 0,\s*'opsz' 24;/,
  );
});

test('R6 e: every static ligature exists in the name list of material-symbols', () => {
  const names = symbolsNameList();
  assert.ok(names.size > 1000, 'the name list of the package was read');

  const matIcon = new RegExp('<mat-icon[^>]*>([^<]*)</mat-icon>', 'g');
  const iconProperty = new RegExp("\\bicon:\\s*'([a-z0-9_]+)'", 'g');
  const missing = [];

  for (const [path, source] of sources) {
    for (const match of source.matchAll(matIcon)) {
      const ligature = match[1].trim();
      if (!ligature || ligature.includes('{{') || ligature.includes('@')) continue;
      if (!names.has(ligature)) missing.push(`${path}: <mat-icon>${ligature}</mat-icon>`);
    }
    for (const match of source.matchAll(iconProperty)) {
      if (!names.has(match[1])) missing.push(`${path}: icon: '${match[1]}'`);
    }
  }

  assert.deepEqual(missing, []);
});

test('R6 f: package.json depends on material-symbols and not on material-icons', () => {
  const pkg = JSON.parse(readSource('package.json'));

  assert.ok(pkg.dependencies['material-symbols'], 'material-symbols is installed');
  assert.equal(pkg.dependencies['material-icons'], undefined);
});
