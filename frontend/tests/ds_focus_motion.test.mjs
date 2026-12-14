// Visible focus (R8) and reduced motion (R9) of the base components.
//
//   node --test tests/ds_focus_motion.test.mjs
//
// Focus is reached with the keyboard (Tab) and, for the mouse case, with a real
// click; every assertion reads what the browser computed.

/* global document, window, getComputedStyle */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TOKEN_PROBE, openHarness } from './support/ds-harness.mjs';

const harnesses = {};
const tokens = {};

before(async () => {
  for (const [key, options] of [
    ['light', { theme: 'light' }],
    ['dark', { theme: 'dark' }],
    ['reduce', { theme: 'light', reducedMotion: 'reduce' }],
  ]) {
    harnesses[key] = await openHarness(options);
    const probe = await TOKEN_PROBE.install(harnesses[key].page);
    assert.deepEqual(probe.missing, [], 'every design token resolves in ' + key);
    tokens[key] = probe.colours;
  }
});

after(async () => {
  for (const key of Object.keys(harnesses)) {
    const errors = harnesses[key].errors;
    await harnesses[key].close();
    assert.deepEqual(errors, [], 'the ' + key + ' harness rendered without page errors');
  }
});

const testid = (id) => '[data-testid="' + id + '"]';
const option = (id, index) => testid(id) + ' .ds-segmented button:nth-of-type(' + (index + 1) + ')';

const OUTLINE_PROPS = ['outline-style', 'outline-width', 'outline-color', 'outline-offset'];
const MOTION_PROPS = [
  'transition-duration',
  'transition-timing-function',
  'animation-duration',
  'animation-iteration-count',
];

const readStyle = (page, selector, props) =>
  page.evaluate(
    ([target, properties]) => {
      const element = document.querySelector(target);
      if (!element) return null;
      const style = getComputedStyle(element);
      const computed = {};
      for (const property of properties) computed[property] = style.getPropertyValue(property);
      return computed;
    },
    [selector, props],
  );

// Tabs forward from wherever the focus is until the target has it. The cases
// below are listed in document order, so one pass reaches all of them.
const tabUntil = async (page, selector, max = 90) => {
  for (let step = 0; step < max; step += 1) {
    await page.keyboard.press('Tab');
    const hit = await page.evaluate(
      (target) => document.activeElement === document.querySelector(target),
      selector,
    );
    if (hit) return true;
  }
  return false;
};

const assertRing = (style, colour, where) => {
  assert.equal(style['outline-style'], 'solid', where + ' outline style');
  assert.equal(parseFloat(style['outline-width']), 3, where + ' outline width');
  assert.equal(style['outline-color'], colour, where + ' outline colour');
  assert.equal(parseFloat(style['outline-offset']), 2, where + ' outline offset');
};

// In document order. A case without a ring of its own marks an input whose
// ring belongs to its container; 'container' is where the ring is drawn.
const FOCUS_CASES = [
  { id: 'btn-primary', ring: true },
  { id: 'btn-primary-lg', ring: true },
  { id: 'btn-soft', ring: true },
  { id: 'btn-ghost', ring: true },
  { id: 'btn-danger', ring: true },
  { id: 'btn-link', ring: true },
  { id: 'icon-btn', ring: true },
  { id: 'icon-btn-sm', ring: true },
  {
    id: 'field-input',
    ring: false,
    container: testid('field') + ' .mat-mdc-text-field-wrapper',
  },
  {
    id: 'field-invalid-input',
    ring: false,
    container: testid('field-invalid') + ' .mat-mdc-text-field-wrapper',
  },
  { id: 'ds-input', ring: true },
  { id: 'ds-input-invalid', ring: true },
  { id: 'ds-select', ring: true },
  { id: 'ds-textarea', ring: true },
  { id: 'search-input', ring: false, container: testid('search') },
  { id: 'context-pill', ring: true },
  { selector: option('segmented', 1), ring: true },
  { selector: option('segmented-empty', 0), ring: true },
  { selector: option('segmented-locked', 0), ring: true },
  { selector: option('segmented-tabs', 1), ring: true },
  { id: 'legacy-field-input', ring: false },
  { id: 'plain-button', ring: true },
  { id: 'plain-link', ring: true },
  { id: 'plain-tabindex', ring: true },
];

test('R8 a–g: keyboard focus draws the acc ring, on the control or on its field container', async () => {
  for (const theme of ['light', 'dark']) {
    const { page } = harnesses[theme];
    const colour = tokens[theme].acc;
    await page.evaluate(() => document.activeElement?.blur());

    for (const focusCase of FOCUS_CASES) {
      const selector = focusCase.selector ?? testid(focusCase.id);
      const where = selector + ' in ' + theme;

      assert.ok(await tabUntil(page, selector), where + ' is reachable with Tab');

      const own = await readStyle(page, selector, OUTLINE_PROPS);
      if (focusCase.ring) {
        assertRing(own, colour, where);
      } else {
        assert.equal(own['outline-style'], 'none', where + ' draws no outline of its own');
      }

      if (focusCase.container) {
        const container = await readStyle(page, focusCase.container, OUTLINE_PROPS);
        assertRing(container, colour, where + ' container');
      }
    }
  }
});

test('R8 h: a ds-btn clicked with the mouse shows no outline', async () => {
  const { page } = harnesses.light;
  await page.evaluate(() => document.activeElement?.blur());

  await page.locator(testid('btn-primary')).click();

  const focused = await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') ?? null,
  );
  assert.equal(focused, 'btn-primary', 'the click focused the button');

  const style = await readStyle(page, testid('btn-primary'), OUTLINE_PROPS);
  assert.equal(style['outline-style'], 'none', 'a mouse click draws no outline');
});

// ----- R9 — reduced motion -----

const MOTION_TARGETS = [
  testid('btn-primary'),
  testid('icon-btn'),
  testid('context-pill'),
  option('segmented', 1),
];

const durations = (value) => value.split(',').map((part) => parseFloat(part));

test('R9 a: without the preference the base components keep one 120ms ease-out transition', async () => {
  const { page } = harnesses.light;

  for (const selector of MOTION_TARGETS) {
    const style = await readStyle(page, selector, MOTION_PROPS);
    for (const duration of durations(style['transition-duration'])) {
      assert.equal(duration, 0.12, selector + ' transition duration');
    }
    for (const timing of style['transition-timing-function'].split(',')) {
      assert.equal(timing.trim(), 'ease-out', selector + ' timing function');
    }
  }
});

test('R9 b: with the preference every transition of the base components collapses', async () => {
  const { page } = harnesses.reduce;

  for (const selector of MOTION_TARGETS) {
    const style = await readStyle(page, selector, MOTION_PROPS);
    for (const duration of durations(style['transition-duration'])) {
      assert.ok(
        duration <= 0.00001,
        selector + ' transition duration under reduced motion (' + duration + 's)',
      );
    }
  }
});

test('R9 c: with the preference a legacy infinite animation stops', async () => {
  const { page } = harnesses.reduce;
  const style = await readStyle(page, testid('spinner'), MOTION_PROPS);

  assert.ok(
    parseFloat(style['animation-duration']) <= 0.00001,
    'the spinner animation duration (' + style['animation-duration'] + ')',
  );
  assert.equal(style['animation-iteration-count'], '1', 'the spinner iterates once');
});

test('R9 d: with the preference a ds-dialog still opens and closes', async () => {
  const { page } = harnesses.reduce;

  await page.evaluate(() => window.harness.openDialog(true));
  const opened = await page.evaluate(
    () => !!document.querySelector('.ds-dialog .mat-mdc-dialog-surface'),
  );
  assert.ok(opened, 'the dialog is open');

  await page.evaluate(() => window.harness.closeDialog());
  const closed = await page.evaluate(
    () => !document.querySelector('.ds-dialog .mat-mdc-dialog-surface'),
  );
  assert.ok(closed, 'the dialog closed and afterClosed resolved');
});
