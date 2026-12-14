// The segmented selector (app-segmented) and its keyboard model.
//
//   node --test tests/ds_segmented.test.mjs
//
// The pure keyboard decision is imported straight from its TypeScript source
// with Node's type stripping, like tests/withdrawal_stats_panel.test.mjs; the
// rendered behaviour is read from the harness in headless Chromium.

/* global document, window, getComputedStyle */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FE_ROOT, TOKEN_PROBE, openHarness } from './support/ds-harness.mjs';

const { nextSegmentIndex, tabStopIndex } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/segmented.util.ts')).href
);

// ----- R4 c–j, R5 d–e — the keyboard decision -----

// Options A, B, C, D with C disabled.
const OPTIONS = [false, false, true, false];
// Only A is enabled.
const LOCKED = [false, true, true, true];

const KEY_CASES = [
  { name: 'R4 c: ArrowRight from A goes to B', current: 0, key: 'ArrowRight', expected: 1 },
  { name: 'R4 c: ArrowDown from A goes to B', current: 0, key: 'ArrowDown', expected: 1 },
  {
    name: 'R4 d: ArrowRight from B skips the disabled C',
    current: 1,
    key: 'ArrowRight',
    expected: 3,
  },
  { name: 'R4 e: ArrowRight from D wraps to A', current: 3, key: 'ArrowRight', expected: 0 },
  { name: 'R4 f: ArrowLeft from A wraps to D', current: 0, key: 'ArrowLeft', expected: 3 },
  { name: 'R4 f: ArrowUp from A wraps to D', current: 0, key: 'ArrowUp', expected: 3 },
  { name: 'R4 g: Home from D goes to A', current: 3, key: 'Home', expected: 0 },
  { name: 'R4 g: End from D stays, so nothing moves', current: 3, key: 'End', expected: null },
  { name: 'R4 h: Space is left to the button', current: 0, key: ' ', expected: null },
  { name: 'R4 h: Enter is left to the button', current: 0, key: 'Enter', expected: null },
  { name: 'R4 i: any other key changes nothing', current: 1, key: 'a', expected: null },
  {
    name: 'R5 d: tabs ArrowRight from A goes to B',
    current: 0,
    key: 'ArrowRight',
    variant: 'tabs',
    expected: 1,
  },
  {
    name: 'R5 d: tabs ArrowLeft from A wraps to D',
    current: 0,
    key: 'ArrowLeft',
    variant: 'tabs',
    expected: 3,
  },
  {
    name: 'R5 d: tabs Home from D goes to A',
    current: 3,
    key: 'Home',
    variant: 'tabs',
    expected: 0,
  },
  {
    name: 'R5 d: tabs End from D stays, so nothing moves',
    current: 3,
    key: 'End',
    variant: 'tabs',
    expected: null,
  },
  {
    name: 'R5 e: tabs ArrowDown changes nothing',
    current: 0,
    key: 'ArrowDown',
    variant: 'tabs',
    expected: null,
  },
  {
    name: 'R5 e: tabs ArrowUp changes nothing',
    current: 0,
    key: 'ArrowUp',
    variant: 'tabs',
    expected: null,
  },
];

test('R4 c–i, R5 d–e: nextSegmentIndex walks, skips, wraps and gives up', () => {
  for (const keyboardCase of KEY_CASES) {
    const disabled = keyboardCase.disabled ?? OPTIONS;
    const variant = keyboardCase.variant ?? 'segmented';
    assert.equal(
      nextSegmentIndex(disabled, keyboardCase.current, keyboardCase.key, variant),
      keyboardCase.expected,
      keyboardCase.name,
    );
  }
});

test('R4 j: nextSegmentIndex returns null when the only enabled option is the current one', () => {
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End']) {
    assert.equal(nextSegmentIndex(LOCKED, 0, key, 'segmented'), null, key + ' with A locked in');
  }
});

const TAB_STOP_CASES = [
  {
    name: 'R4 a: the selected option carries the tab stop',
    disabled: OPTIONS,
    selected: 1,
    expected: 1,
  },
  {
    name: 'R4 b: with nothing selected the first enabled option carries it',
    disabled: OPTIONS,
    selected: -1,
    expected: 0,
  },
  {
    name: 'a selected option that is disabled falls back to the first enabled one',
    disabled: [true, false, false],
    selected: 0,
    expected: 1,
  },
  {
    name: 'no enabled option leaves no tab stop',
    disabled: [true, true],
    selected: -1,
    expected: -1,
  },
  { name: 'an empty group leaves no tab stop', disabled: [], selected: -1, expected: -1 },
];

test('R4 a–b: tabStopIndex picks the selected enabled option, else the first enabled one', () => {
  for (const tabStopCase of TAB_STOP_CASES) {
    assert.equal(
      tabStopIndex(tabStopCase.disabled, tabStopCase.selected),
      tabStopCase.expected,
      tabStopCase.name,
    );
  }
});

// ----- The rendered component -----

const THEMES = ['light', 'dark'];
const harnesses = {};
const tokens = {};
const shadowTokens = {};

before(async () => {
  for (const theme of THEMES) {
    harnesses[theme] = await openHarness({ theme });
    const probe = await TOKEN_PROBE.install(harnesses[theme].page);
    assert.deepEqual(probe.missing, [], 'every design token resolves in ' + theme);
    tokens[theme] = probe.colours;
    shadowTokens[theme] = probe.shadow;
  }
});

after(async () => {
  for (const theme of THEMES) {
    const errors = harnesses[theme].errors;
    await harnesses[theme].close();
    assert.deepEqual(errors, [], 'the ' + theme + ' harness rendered without page errors');
  }
});

const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const SIDES = ['top', 'right', 'bottom', 'left'];

// The computed padding shorthand collapses equal sides; expand it to four.
const paddingSides = (padding) => {
  const parts = padding.split(' ');
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  return parts;
};

// The keyboard model moves the focus and the selection together, so a case
// that starts on an option reaches it with the arrows from the reset state
// (option B) instead of focusing an unselected option.
const reachAndPress = async (page, id, reach, key) => {
  await page.focus(option(id, 1));
  for (const step of reach) {
    await page.keyboard.press(step);
    await flush(page);
  }

  // Reaching the option emits; only what the key under test emits counts.
  await page.evaluate(() => {
    window.harness.events.length = 0;
  });

  await page.keyboard.press(key);
  await flush(page);
  return page.evaluate(
    (selector) => {
      const buttons = [...document.querySelectorAll(selector)];
      return {
        focused: buttons.indexOf(document.activeElement),
        checked: buttons.map((button) => button.getAttribute('aria-checked')),
        selected: buttons.map((button) => button.getAttribute('aria-selected')),
      };
    },
    group(id) + ' button',
  );
};

const testid = (id) => '[data-testid="' + id + '"]';
const group = (id) => testid(id) + ' .ds-segmented';
const option = (id, index) => group(id) + ' button:nth-of-type(' + (index + 1) + ')';

const reset = (page) => page.evaluate(() => window.harness.reset());
const flush = (page) => page.evaluate(() => window.harness.flush());

// Renders, then waits for the colour transitions the change started, twice:
// a transition can begin on the tick the flush schedules.
const settleLook = async (page, id) => {
  await flush(page);
  for (let pass = 0; pass < 2; pass += 1) {
    await page.evaluate((selector) => {
      const container = document.querySelector(selector);
      const elements = [container, ...container.querySelectorAll('button')];
      return Promise.all(
        elements
          .flatMap((element) => element.getAnimations())
          .map((animation) => animation.finished.catch(() => undefined)),
      );
    }, group(id));
    await flush(page);
  }
};
const events = (page) => page.evaluate(() => window.harness.events.slice());

const readStyle = (page, selector) =>
  page.evaluate((target) => {
    const element = document.querySelector(target);
    if (!element) return null;
    const style = getComputedStyle(element);
    const computed = {};
    for (const property of [
      'width',
      'height',
      'background-color',
      'color',
      'font-size',
      'font-weight',
      'border-top-left-radius',
      'padding',
      'box-shadow',
      'opacity',
      'align-self',
    ]) {
      computed[property] = style.getPropertyValue(property);
    }
    return computed;
  }, selector);

const readGroup = (page, id) =>
  page.evaluate((selector) => {
    const container = document.querySelector(selector);
    if (!container) return null;
    return {
      role: container.getAttribute('role'),
      ariaLabel: container.getAttribute('aria-label'),
      options: [...container.querySelectorAll('button')].map((button) => ({
        role: button.getAttribute('role'),
        label: [...button.childNodes]
          .filter((node) => node.nodeType === 3)
          .map((node) => node.textContent)
          .join('')
          .trim(),
        checked: button.getAttribute('aria-checked'),
        selected: button.getAttribute('aria-selected'),
        controls: button.getAttribute('aria-controls'),
        tabindex: button.getAttribute('tabindex'),
        disabled: button.hasAttribute('disabled'),
        icon: button.firstElementChild
          ? {
              classes: button.firstElementChild.className,
              ariaHidden: button.firstElementChild.getAttribute('aria-hidden'),
            }
          : null,
      })),
    };
  }, group(id));

const readLook = (page, id) =>
  page.evaluate((selector) => {
    const container = document.querySelector(selector);
    const pick = (element) => {
      const style = getComputedStyle(element);
      return {
        background: style.getPropertyValue('background-color'),
        color: style.getPropertyValue('color'),
        weight: style.getPropertyValue('font-weight'),
        radius: style.getPropertyValue('border-top-left-radius'),
        padding: style.getPropertyValue('padding'),
        shadow: style.getPropertyValue('box-shadow'),
      };
    };
    return {
      container: pick(container),
      options: [...container.querySelectorAll('button')].map(pick),
    };
  }, group(id));

const focusAndKeys = async (page, id, from, key) => {
  await page.focus(option(id, from));
  await page.keyboard.press(key);
  await flush(page);
  return page.evaluate(
    (selector) => {
      const buttons = [...document.querySelectorAll(selector)];
      return {
        focused: buttons.indexOf(document.activeElement),
        checked: buttons.map((button) => button.getAttribute('aria-checked')),
        selected: buttons.map((button) => button.getAttribute('aria-selected')),
      };
    },
    group(id) + ' button',
  );
};

test('R3 a–b, g: the default variant is a radiogroup with one radio per option, in order', async () => {
  const { page } = harnesses.light;
  await reset(page);

  const rendered = await readGroup(page, 'segmented');
  assert.equal(rendered.role, 'radiogroup', 'the container is a radiogroup');
  assert.equal(rendered.ariaLabel, 'Periodo', 'the group carries its accessible name');
  assert.deepEqual(
    rendered.options.map((entry) => entry.label),
    ['A', 'B', 'C', 'D'],
    'one option per input, in order',
  );
  for (const entry of rendered.options) {
    assert.equal(entry.role, 'radio', 'every option is a radio');
  }
  assert.deepEqual(
    rendered.options.map((entry) => entry.checked),
    ['false', 'true', 'false', 'false'],
    'only the option the value points at is checked',
  );
  assert.deepEqual(
    rendered.options[0].icon,
    { classes: 'material-symbols-rounded', ariaHidden: 'true' },
    'an option with an icon renders it before the label',
  );
  assert.equal(rendered.options[1].icon, null, 'an option without an icon renders none');
});

test('R3 c: the container and the options compute the section 5 look in both themes', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];
    const where = 'app-segmented in ' + theme;
    await reset(page);
    await settleLook(page, 'segmented');

    const look = await readLook(page, 'segmented');
    assert.equal(look.container.background, token.fill, where + ' container background');
    assert.ok(
      parseFloat(look.container.radius) >= 20,
      where + ' container is a pill (' + look.container.radius + ')',
    );
    const padding = paddingSides(look.container.padding);
    for (const side of SIDES) {
      assert.equal(padding[SIDES.indexOf(side)], '4px', where + ' container ' + side + ' padding');
    }

    const selected = look.options[1];
    assert.equal(selected.background, token.card, where + ' selected background');
    assert.equal(selected.weight, '600', where + ' selected weight');
    assert.equal(selected.shadow, shadowTokens[theme], where + ' selected shadow');

    for (const index of [0, 2, 3]) {
      const other = look.options[index];
      assert.equal(other.background, TRANSPARENT, where + ' option ' + index + ' background');
      assert.equal(other.weight, '500', where + ' option ' + index + ' weight');
      assert.equal(other.color, token.muted, where + ' option ' + index + ' colour');
    }
  }
});

test('R3 d–f: a click selects an unselected enabled option once, and a disabled one never', async () => {
  const { page } = harnesses.light;
  await reset(page);

  await page.click(option('segmented', 3));
  await flush(page);
  assert.deepEqual(
    await events(page),
    [{ group: 'segmented', value: 'd' }],
    'the click emits once',
  );
  let rendered = await readGroup(page, 'segmented');
  assert.deepEqual(
    rendered.options.map((entry) => entry.checked),
    ['false', 'false', 'false', 'true'],
    'aria-checked moved to the clicked option',
  );

  await page.click(option('segmented', 3));
  await flush(page);
  assert.equal((await events(page)).length, 1, 'clicking the selected option emits nothing');

  rendered = await readGroup(page, 'segmented');
  assert.equal(rendered.options[2].disabled, true, 'the disabled option carries the attribute');
  const disabledStyle = await readStyle(page, option('segmented', 2));
  assert.equal(disabledStyle.opacity, '0.5', 'the disabled option is dimmed');

  await page.locator(option('segmented', 2)).click({ force: true });
  await flush(page);
  assert.equal((await events(page)).length, 1, 'a disabled option changes nothing');
  rendered = await readGroup(page, 'segmented');
  assert.deepEqual(
    rendered.options.map((entry) => entry.checked),
    ['false', 'false', 'false', 'true'],
    'the selection did not move to the disabled option',
  );
});

test('R4 a–b: Tab lands on the selected option, or on the first one when nothing is selected', async () => {
  const { page } = harnesses.light;
  await reset(page);

  const rendered = await readGroup(page, 'segmented');
  assert.deepEqual(
    rendered.options.map((entry) => entry.tabindex),
    ['-1', '0', '-1', '-1'],
    'only the selected option is in the tab order',
  );

  await page.focus(testid('anchor-segmented'));
  await page.keyboard.press('Tab');
  let focused = await page.evaluate(
    (selector) => {
      const buttons = [...document.querySelectorAll(selector)];
      return buttons.indexOf(document.activeElement);
    },
    group('segmented') + ' button',
  );
  assert.equal(focused, 1, 'Tab focuses the selected option');

  const empty = await readGroup(page, 'segmented-empty');
  assert.deepEqual(
    empty.options.map((entry) => entry.tabindex),
    ['0', '-1', '-1', '-1'],
    'with nothing selected the first enabled option is in the tab order',
  );
  assert.deepEqual(
    empty.options.map((entry) => entry.checked),
    ['false', 'false', 'false', 'false'],
    'nothing is checked',
  );

  await page.focus(testid('anchor-empty'));
  await page.keyboard.press('Tab');
  focused = await page.evaluate(
    (selector) => {
      const buttons = [...document.querySelectorAll(selector)];
      return buttons.indexOf(document.activeElement);
    },
    group('segmented-empty') + ' button',
  );
  assert.equal(focused, 0, 'Tab focuses the first option');
});

const RENDERED_KEYS = [
  {
    name: 'R4 c: ArrowRight from A selects B',
    reach: ['ArrowLeft'],
    key: 'ArrowRight',
    expected: 1,
  },
  { name: 'R4 c: ArrowDown from A selects B', reach: ['ArrowLeft'], key: 'ArrowDown', expected: 1 },
  { name: 'R4 d: ArrowRight from B skips C', reach: [], key: 'ArrowRight', expected: 3 },
  {
    name: 'R4 e: ArrowRight from D wraps to A',
    reach: ['ArrowRight'],
    key: 'ArrowRight',
    expected: 0,
  },
  {
    name: 'R4 f: ArrowLeft from A wraps to D',
    reach: ['ArrowLeft'],
    key: 'ArrowLeft',
    expected: 3,
  },
  { name: 'R4 f: ArrowUp from A wraps to D', reach: ['ArrowLeft'], key: 'ArrowUp', expected: 3 },
  { name: 'R4 g: Home from D goes to A', reach: ['ArrowRight'], key: 'Home', expected: 0 },
  { name: 'R4 g: End from D stays on D', reach: ['ArrowRight'], key: 'End', expected: 3 },
];

test('R4 c–g: the arrows move the focus and the selection', async () => {
  const { page } = harnesses.light;

  for (const keyboardCase of RENDERED_KEYS) {
    await reset(page);
    const state = await reachAndPress(page, 'segmented', keyboardCase.reach, keyboardCase.key);
    assert.equal(state.focused, keyboardCase.expected, keyboardCase.name + ' focus');
    assert.equal(state.checked[keyboardCase.expected], 'true', keyboardCase.name + ' selection');
  }
});

test('R4 h: Space and Enter select the focused option', async () => {
  const { page } = harnesses.light;

  for (const key of ['Space', 'Enter']) {
    await reset(page);
    await page.focus(testid('anchor-empty'));
    await page.keyboard.press('Tab');
    await page.keyboard.press(key);
    await flush(page);

    const rendered = await readGroup(page, 'segmented-empty');
    assert.equal(rendered.options[0].checked, 'true', key + ' selects the focused option');
    assert.deepEqual(await events(page), [{ group: 'empty', value: 'a' }], key + ' emits once');
  }
});

test('R4 i: any other key changes nothing', async () => {
  const { page } = harnesses.light;
  await reset(page);

  const state = await reachAndPress(page, 'segmented', ['ArrowLeft'], 'a');
  assert.equal(state.focused, 0, 'the focus stays');
  assert.deepEqual(state.checked, ['true', 'false', 'false', 'false'], 'the selection stays');
  assert.deepEqual(await events(page), [], 'nothing is emitted');
});

test('R4 j: with every option but A disabled, ArrowRight keeps A focused and selected', async () => {
  const { page } = harnesses.light;
  await reset(page);

  await page.focus(testid('anchor-locked'));
  await page.keyboard.press('Tab');
  const state = await focusAndKeys(page, 'segmented-locked', 0, 'ArrowRight');

  assert.equal(state.focused, 0, 'A stays focused');
  assert.deepEqual(state.checked, ['true', 'false', 'false', 'false'], 'A stays selected');
  assert.deepEqual(await events(page), [], 'nothing is emitted');
});

test('R5 a–b: the tabs variant is a tablist with aria-selected and aria-controls', async () => {
  const { page } = harnesses.light;
  await reset(page);

  const rendered = await readGroup(page, 'segmented-tabs');
  assert.equal(rendered.role, 'tablist', 'the container is a tablist');
  assert.equal(rendered.ariaLabel, 'Pestañas', 'the tablist carries its accessible name');
  for (const entry of rendered.options) {
    assert.equal(entry.role, 'tab', 'every option is a tab');
    assert.equal(entry.checked, null, 'a tab carries no aria-checked');
  }
  assert.deepEqual(
    rendered.options.map((entry) => entry.selected),
    ['false', 'true', 'false', 'false'],
    'the selected tab says so',
  );
  assert.equal(rendered.options[0].controls, 'panel-a', 'a tab points at the panel it controls');
});

test('R5 c: the tabs host aligns to the start and does not stretch', async () => {
  const { page } = harnesses.light;
  await reset(page);

  const host = await readStyle(page, testid('segmented-tabs'));
  assert.equal(host['align-self'], 'flex-start', 'the host aligns to the start');
  const width = parseFloat(host.width);
  assert.ok(
    width > 0 && width < 600,
    'the host is narrower than its 600px parent (' + host.width + ')',
  );
});

const TABS_KEYS = [
  {
    name: 'R5 d: ArrowRight from A goes to B',
    reach: ['ArrowLeft'],
    key: 'ArrowRight',
    expected: 1,
  },
  {
    name: 'R5 d: ArrowLeft from A wraps to D',
    reach: ['ArrowLeft'],
    key: 'ArrowLeft',
    expected: 3,
  },
  { name: 'R5 d: Home from D goes to A', reach: ['ArrowRight'], key: 'Home', expected: 0 },
  { name: 'R5 d: End from D stays on D', reach: ['ArrowRight'], key: 'End', expected: 3 },
  { name: 'R5 e: ArrowDown changes nothing', reach: ['ArrowLeft'], key: 'ArrowDown', expected: 0 },
  { name: 'R5 e: ArrowUp changes nothing', reach: ['ArrowLeft'], key: 'ArrowUp', expected: 0 },
];

test('R5 d–e: the tabs variant answers the horizontal keys and ignores the vertical ones', async () => {
  const { page } = harnesses.light;

  for (const keyboardCase of TABS_KEYS) {
    await reset(page);
    const state = await reachAndPress(page, 'segmented-tabs', keyboardCase.reach, keyboardCase.key);
    assert.equal(state.focused, keyboardCase.expected, keyboardCase.name + ' focus');
    assert.equal(state.selected[keyboardCase.expected], 'true', keyboardCase.name + ' selection');
  }
});

test('R5 f: the tabs variant computes the same look as the default one', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    await reset(page);
    await settleLook(page, 'segmented');
    await settleLook(page, 'segmented-tabs');

    const defaultLook = await readLook(page, 'segmented');
    const tabsLook = await readLook(page, 'segmented-tabs');
    assert.deepEqual(tabsLook, defaultLook, 'the look in ' + theme);
  }
});
