// The base components of the redesign (docs/design-system.md section 5): the
// ds-* classes rendered in headless Chromium through tests/support/ds-harness.mjs.
//
//   node --test tests/ds_base_components.test.mjs
//
// Every assertion reads what the browser computed for a rendered element;
// nothing here reads the text of src/.

/* global document, window, getComputedStyle */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { FE_ROOT, TOKEN_PROBE, openHarness } from './support/ds-harness.mjs';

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

// ----- Reading what the browser computed -----

const STYLE_PROPS = [
  'display',
  'width',
  'height',
  'min-height',
  'background-color',
  'color',
  'font-size',
  'font-weight',
  'line-height',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-color',
  'box-shadow',
  'opacity',
  'cursor',
  'filter',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin-bottom',
  'gap',
  'row-gap',
  'column-gap',
  'overflow',
  'align-items',
  'justify-content',
  'align-self',
  'object-fit',
  'transition-duration',
  'transition-timing-function',
];

const testid = (id) => '[data-testid="' + id + '"]';

async function readStyle(page, selector, pseudo = null) {
  return page.evaluate(
    ([target, pseudoElement, props]) => {
      const element = document.querySelector(target);
      if (!element) return null;
      const style = getComputedStyle(element, pseudoElement || undefined);
      const computed = {};
      for (const property of props) computed[property] = style.getPropertyValue(property);
      return computed;
    },
    [selector, pseudo, STYLE_PROPS],
  );
}

// Waits for the transitions of an element to finish, so the style read
// afterwards is the resting colour and not a frame of the 120ms transition.
async function settle(page, selector) {
  for (let pass = 0; pass < 2; pass += 1) {
    await page.evaluate((target) => {
      const element = document.querySelector(target);
      if (!element) return undefined;
      return Promise.all(
        element.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
      );
    }, selector);
  }
}

async function hover(page, id) {
  const selector = testid(id);
  await page.hover(selector);
  await settle(page, selector);
}

// ----- R1 — buttons -----

const R1_BUTTONS = [
  { id: 'btn-primary', height: '44px', background: 'acc', color: 'on-acc', weight: '600' },
  { id: 'btn-primary-lg', height: '54px', background: 'acc', color: 'on-acc', weight: '600' },
  { id: 'btn-soft', height: '44px', background: 'fill', color: 'ink', weight: '500' },
  { id: 'btn-ghost', height: '44px', background: 'transparent', color: 'muted', weight: '500' },
  { id: 'btn-danger', height: '44px', background: 'bad', color: 'card', weight: '500' },
];

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

test('R1 a–e: every ds-btn variant computes the section 5 look in both themes', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];

    for (const button of R1_BUTTONS) {
      const style = await readStyle(page, testid(button.id));
      const where = button.id + ' in ' + theme;

      assert.equal(style.height, button.height, where + ' height');
      assert.equal(
        style['background-color'],
        button.background === 'transparent' ? TRANSPARENT : token[button.background],
        where + ' background',
      );
      assert.equal(style.color, token[button.color], where + ' text');
      assert.equal(style['font-weight'], button.weight, where + ' weight');
      assert.equal(style['font-size'], '15px', where + ' size');
      assert.ok(
        parseFloat(style['border-top-left-radius']) >= 22,
        where + ' is a pill (' + style['border-top-left-radius'] + ')',
      );
    }
  }
});

test('R1 f: the icon buttons are 44px and 40px circles with a muted icon', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];

    for (const [id, size] of [
      ['icon-btn', '44px'],
      ['icon-btn-sm', '40px'],
    ]) {
      const where = id + ' in ' + theme;
      const button = await readStyle(page, testid(id));
      const icon = await readStyle(page, testid(id) + ' .material-symbols-rounded');

      assert.equal(button.width, size, where + ' width');
      assert.equal(button.height, size, where + ' height');
      assert.equal(button['border-top-left-radius'], '50%', where + ' is a circle');
      assert.equal(button['background-color'], TRANSPARENT, where + ' background');
      assert.equal(icon.color, tokens[theme].muted, where + ' icon colour');
      assert.equal(icon['font-size'], '20px', where + ' icon size');
    }
  }
});

test('R1 g–i: hover keeps the tokens of S5 and the disabled controls do not answer it', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];

    try {
      const hoverCases = [
        ['btn-soft', token.line, token.ink],
        ['btn-ghost', token.fill, token.ink],
        ['icon-btn', token.fill, token.ink],
        ['btn-danger', token['err-ink'], token.card],
      ];

      for (const [id, background, color] of hoverCases) {
        await hover(page, id);
        const style = await readStyle(page, testid(id));
        const where = id + ' hovered in ' + theme;

        assert.equal(style['background-color'], background, where + ' background');
        assert.equal(style.color, color, where + ' text');
      }

      await hover(page, 'btn-primary');
      const primary = await readStyle(page, testid('btn-primary'));
      assert.equal(primary['background-color'], token.acc, 'the primary keeps acc on hover');
      assert.equal(
        primary.filter,
        theme === 'dark' ? 'brightness(1.1)' : 'brightness(0.92)',
        'the primary hover filter in ' + theme,
      );

      const disabledCases = [
        ['btn-primary-disabled', 'btn-primary'],
        ['btn-soft-aria-disabled', 'btn-soft'],
        ['icon-btn-disabled', 'icon-btn'],
      ];

      for (const [id, twin] of disabledCases) {
        await hover(page, id);
        const disabled = await readStyle(page, testid(id));
        const rest = await readStyle(page, testid(twin));
        const where = id + ' hovered in ' + theme;

        assert.equal(disabled.opacity, '0.5', where + ' opacity');
        assert.equal(disabled.cursor, 'not-allowed', where + ' cursor');
        assert.equal(disabled['background-color'], rest['background-color'], where + ' background');
        assert.equal(disabled.color, rest.color, where + ' text');
      }
    } finally {
      await page.mouse.move(0, 0);
    }
  }
});

test('R1 j: the primary button follows an institution accent', async () => {
  const { page } = harnesses.light;

  try {
    await page.evaluate(() =>
      document.documentElement.style.setProperty('--color-acc', 'rgb(1, 2, 3)'),
    );
    await settle(page, testid('btn-primary'));
    const overridden = await readStyle(page, testid('btn-primary'));
    assert.equal(overridden['background-color'], 'rgb(1, 2, 3)', 'the override reaches the button');
  } finally {
    await page.evaluate(() => document.documentElement.style.removeProperty('--color-acc'));
  }

  await settle(page, testid('btn-primary'));
  const restored = await readStyle(page, testid('btn-primary'));
  assert.equal(restored['background-color'], tokens.light.acc, 'the override is gone again');
});

// ----- R2 — form fields and search box -----

const FIELD_BORDERS = ['top', 'right', 'bottom', 'left'];

const hiddenInside = (page, selector, targets) =>
  page.evaluate(
    ([base, selectors]) => {
      const read = (target) => {
        const element = document.querySelector(target);
        return element ? getComputedStyle(element).display : 'absent';
      };
      const out = {};
      for (const selector of selectors) out[selector] = read(base + ' ' + selector);
      return out;
    },
    [selector, targets],
  );

test('R2 a–c: mat-form-field.ds-field computes the section 5 field, valid and invalid', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];
    const where = 'ds-field in ' + theme;

    const wrapper = await readStyle(page, testid('field') + ' .mat-mdc-text-field-wrapper');
    assert.equal(wrapper.height, '52px', where + ' height');
    assert.equal(wrapper['background-color'], token.fill, where + ' background');
    assert.equal(wrapper['border-top-left-radius'], '14px', where + ' radius');
    for (const side of FIELD_BORDERS) {
      assert.equal(
        wrapper['border-' + side + '-width'],
        '0px',
        where + ' has no ' + side + ' border',
      );
    }

    // The legacy overrides of the infix are unlayered !important; the ds rule
    // has to win over them for the value to sit centred in the 52px field.
    const infix = await readStyle(page, testid('field') + ' .mat-mdc-form-field-infix');
    assert.equal(infix['padding-top'], '14px', where + ' infix top padding');
    assert.equal(infix['padding-left'], '0px', where + ' infix left padding');

    const hidden = await hiddenInside(page, testid('field'), [
      '.mdc-line-ripple',
      '.mdc-floating-label',
      '.mat-mdc-form-field-focus-overlay',
    ]);
    for (const [part, display] of Object.entries(hidden)) {
      assert.ok(display === 'absent' || display === 'none', where + ' shows no ' + part);
    }

    const input = await readStyle(page, testid('field-input'));
    assert.equal(input['font-size'], '16px', where + ' input size');
    assert.equal(input.color, token.ink, where + ' input colour');

    const invalid = await readStyle(page, testid('field-invalid') + ' .mat-mdc-text-field-wrapper');
    const ring = invalid['box-shadow'];
    assert.ok(ring.includes('inset'), where + ' invalid ring is inset (' + ring + ')');
    assert.ok(ring.includes('2px'), where + ' invalid ring is 2px (' + ring + ')');
    assert.ok(ring.includes(token['err-line']), where + ' invalid ring colour (' + ring + ')');

    const error = await readStyle(page, testid('field-invalid-error'));
    assert.equal(error.color, token.bad, where + ' error colour');
  }
});

test('R2 d–h: the label, the native fields and the error text compute the section 5 field', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];

    const label = await readStyle(page, '[data-testid="ds-fields"] .ds-label');
    const where = 'ds-label in ' + theme;
    assert.equal(label['font-size'], '14px', where + ' size');
    assert.equal(label['font-weight'], '600', where + ' weight');
    assert.equal(label.color, token.muted, where + ' colour');
    assert.equal(label['margin-bottom'], '6px', where + ' bottom margin');

    for (const id of ['ds-input', 'ds-select', 'ds-textarea']) {
      const field = await readStyle(page, testid(id));
      const at = id + ' in ' + theme;
      assert.equal(field['background-color'], token.fill, at + ' background');
      assert.equal(field['border-top-left-radius'], '14px', at + ' radius');
      assert.equal(field['font-size'], '16px', at + ' size');
      assert.equal(field.color, token.ink, at + ' colour');
      for (const side of FIELD_BORDERS) {
        assert.equal(field['border-' + side + '-width'], '0px', at + ' has no ' + side + ' border');
        assert.equal(field['padding-' + side], '16px', at + ' ' + side + ' padding');
      }
      if (id === 'ds-textarea') {
        assert.equal(field['min-height'], '104px', at + ' min height');
      } else {
        assert.equal(field.height, '52px', at + ' height');
      }
    }

    const invalid = await readStyle(page, testid('ds-input-invalid'));
    const ring = invalid['box-shadow'];
    assert.ok(ring.includes('inset'), 'ds-input-invalid ring is inset (' + ring + ')');
    assert.ok(ring.includes('2px'), 'ds-input-invalid ring is 2px (' + ring + ')');
    assert.ok(
      ring.includes(token['err-line']),
      'ds-input-invalid ring colour in ' + theme + ' (' + ring + ')',
    );

    const error = await readStyle(page, testid('ds-field-error'));
    assert.equal(error['font-size'], '13px', 'ds-field-error size');
    assert.equal(error.color, token.bad, 'ds-field-error colour in ' + theme);
  }
});

test('R2 i: the search box is a 40px pill with the icon first', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];
    const where = 'ds-search in ' + theme;

    const box = await readStyle(page, testid('search'));
    assert.equal(box.height, '40px', where + ' height');
    assert.equal(box['background-color'], token.fill, where + ' background');
    assert.ok(
      parseFloat(box['border-top-left-radius']) >= 20,
      where + ' is a pill (' + box['border-top-left-radius'] + ')',
    );

    const order = await page.evaluate((selector) => {
      const element = document.querySelector(selector);
      return [...element.children].map((child) => child.className);
    }, testid('search'));
    assert.match(order[0], /material-symbols-rounded/, where + ' puts the icon first');

    const icon = await readStyle(page, testid('search') + ' .material-symbols-rounded');
    assert.equal(icon.color, token.muted, where + ' icon colour');

    const input = await readStyle(page, testid('search-input'));
    assert.equal(input['background-color'], TRANSPARENT, where + ' input background');
  }
});

// ----- R6 — chips and marks -----

test('R6 a–d: the chips compute their section 5 look in both themes', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];
    const where = 'ds-chip in ' + theme;

    const base = await readStyle(page, testid('chip'));
    assert.equal(base.display, 'inline-flex', where + ' display');
    assert.equal(base['padding-top'], '3px', where + ' top padding');
    assert.equal(base['padding-bottom'], '3px', where + ' bottom padding');
    assert.equal(base['padding-left'], '10px', where + ' left padding');
    assert.equal(base['padding-right'], '10px', where + ' right padding');
    assert.ok(
      parseFloat(base['border-top-left-radius']) >= 10,
      where + ' is a pill (' + base['border-top-left-radius'] + ')',
    );
    assert.equal(base['font-size'], '13px', where + ' size');
    assert.equal(base['font-weight'], '600', where + ' weight');
    assert.equal(base['row-gap'], '4px', where + ' row gap');
    assert.equal(base['column-gap'], '4px', where + ' column gap');

    const icon = await readStyle(page, testid('chip') + ' .material-symbols-rounded');
    assert.equal(icon['font-size'], '16px', where + ' icon size');

    const variants = [
      ['chip-justified', token['good-soft'], token.good],
      ['chip-pending', token.fill, token.muted],
      ['chip-dev', token['acc-soft'], token['acc-ink']],
    ];

    for (const [id, background, color] of variants) {
      const chip = await readStyle(page, testid(id));
      assert.equal(chip['background-color'], background, id + ' background in ' + theme);
      assert.equal(chip.color, color, id + ' text in ' + theme);
    }

    for (const [id, color] of [
      ['chip-justified', token.good],
      ['chip-pending', token.muted],
    ]) {
      const chipIcon = await readStyle(page, testid(id) + ' .material-symbols-rounded');
      assert.equal(chipIcon.color, color, id + ' icon in ' + theme);
    }

    const devText = await page.evaluate(
      (selector) => document.querySelector(selector).textContent.trim(),
      testid('chip-dev'),
    );
    assert.equal(devText, 'En desarrollo', 'the dev chip says En desarrollo');
  }
});

test('R6 e–g: the type marks and the context pill compute the section 5 look', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];

    for (const [id, square] of [
      ['type-mark-f', token.f],
      ['type-mark-at', token.at],
    ]) {
      const mark = await readStyle(page, testid(id));
      const before = await readStyle(page, testid(id), '::before');
      const where = id + ' in ' + theme;

      assert.equal(mark.color, token.ink, where + ' text colour');
      assert.equal(mark['font-size'], '14px', where + ' size');
      assert.equal(mark['font-weight'], '500', where + ' weight');
      assert.equal(before.width, '10px', where + ' square width');
      assert.equal(before.height, '10px', where + ' square height');
      assert.equal(before['border-top-left-radius'], '3px', where + ' square radius');
      assert.equal(before['background-color'], square, where + ' square colour');
    }

    const pill = await readStyle(page, testid('context-pill'));
    const where = 'ds-context-pill in ' + theme;
    assert.equal(pill.height, '44px', where + ' height');
    assert.equal(pill['background-color'], token.fill, where + ' background');
    assert.ok(
      parseFloat(pill['border-top-left-radius']) >= 22,
      where + ' is a pill (' + pill['border-top-left-radius'] + ')',
    );
    assert.equal(pill.color, token.ink, where + ' text colour');
    assert.equal(pill['font-size'], '14px', where + ' size');
    assert.equal(pill['font-weight'], '500', where + ' weight');

    const icons = await page.evaluate(
      (selector) =>
        [...document.querySelectorAll(selector + ' .material-symbols-rounded')].map(
          (element) => getComputedStyle(element).color,
        ),
      testid('context-pill'),
    );
    assert.equal(icons.length, 2, where + ' has two icons');
    for (const color of icons) {
      assert.equal(color, token.muted, where + ' icon colour');
    }

    const pillIcon = await readStyle(page, testid('context-pill') + ' .material-symbols-rounded');
    assert.equal(pillIcon['font-size'], '20px', where + ' icon size');

    try {
      await hover(page, 'context-pill');
      const hovered = await readStyle(page, testid('context-pill'));
      assert.equal(hovered['background-color'], token.line, where + ' hover background');
    } finally {
      await page.mouse.move(0, 0);
    }
  }
});

// ----- R7 — card, dialog panel and avatar -----

test('R7 a: the card computes the section 5 surface', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const card = await readStyle(page, testid('card'));
    const where = 'ds-card in ' + theme;

    assert.equal(card['background-color'], tokens[theme].card, where + ' background');
    assert.equal(card.color, tokens[theme].ink, where + ' colour');
    assert.equal(card['border-top-left-radius'], '22px', where + ' radius');
    for (const side of FIELD_BORDERS) {
      assert.equal(card['padding-' + side], '24px', where + ' ' + side + ' padding');
    }
    assert.equal(card['box-shadow'], shadowTokens[theme], where + ' shadow');
  }
});

test('R7 b–d: the dialog opened with ds-dialog computes the section 5 panel', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];
    const where = 'ds-dialog in ' + theme;

    await page.evaluate(() => window.harness.openDialog(true));
    try {
      const surface = await readStyle(page, '.mat-mdc-dialog-surface');
      assert.equal(surface['background-color'], token.card, where + ' background');
      assert.equal(surface.color, token.ink, where + ' colour');
      assert.equal(surface['border-top-left-radius'], '24px', where + ' radius');

      const title = await readStyle(page, testid('dialog-title'));
      assert.equal(title['font-size'], '19px', where + ' title size');
      assert.equal(title['font-weight'], '600', where + ' title weight');
      assert.equal(title.color, token.ink, where + ' title colour');

      const actions = await readStyle(page, testid('dialog-actions'));
      assert.equal(actions['justify-content'], 'flex-end', where + ' actions alignment');
      assert.equal(actions['row-gap'], '8px', where + ' actions row gap');
      assert.equal(actions['column-gap'], '8px', where + ' actions column gap');
    } finally {
      await page.evaluate(() => window.harness.closeDialog());
    }
  }
});

test('R7 f–h: the avatar computes its circle in both sizes and clips the image', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];
    const token = tokens[theme];
    const where = 'ds-avatar in ' + theme;

    const avatar = await readStyle(page, testid('avatar'));
    assert.equal(avatar.width, '40px', where + ' width');
    assert.equal(avatar.height, '40px', where + ' height');
    assert.equal(avatar['border-top-left-radius'], '50%', where + ' is a circle');
    assert.equal(avatar['background-color'], token['acc-soft'], where + ' background');
    assert.equal(avatar.color, token['acc-ink'], where + ' text colour');
    assert.equal(avatar['font-weight'], '600', where + ' weight');
    assert.equal(avatar['font-size'], '16px', where + ' size');

    const sized = await readStyle(page, testid('avatar-sized'));
    assert.equal(sized.width, '64px', where + ' sized width');
    assert.equal(sized.height, '64px', where + ' sized height');
    assert.equal(sized['font-size'], '25.6px', where + ' sized text');

    const circle = await readStyle(page, testid('avatar-img'));
    const image = await readStyle(page, testid('avatar-img') + ' img');
    assert.equal(image.width, circle.width, where + ' image width');
    assert.equal(image.height, circle.height, where + ' image height');
    assert.equal(image['object-fit'], 'cover', where + ' image fit');
    assert.equal(circle['border-top-left-radius'], '50%', where + ' clips to a circle');
    assert.equal(circle.overflow, 'hidden', where + ' clips its content');
  }
});

// ----- R10 — token-only colours -----

const R10_BUTTONS = [
  'btn-primary',
  'btn-primary-lg',
  'btn-soft',
  'btn-ghost',
  'btn-danger',
  'btn-link',
  'btn-primary-disabled',
  'btn-soft-aria-disabled',
  'icon-btn',
  'icon-btn-sm',
  'icon-btn-disabled',
];

const R10_SEGMENTED = ['segmented', 'segmented-empty', 'segmented-locked', 'segmented-tabs'];

// Only these fixtures carry a Material icon inside them.
const R10_ICON_BUTTONS = ['icon-btn', 'icon-btn-sm', 'icon-btn-disabled'];
const R10_ICON_CHIPS = ['chip', 'chip-justified', 'chip-pending'];
const R10_ICON_SEGMENTED = ['segmented', 'segmented-empty'];

const iconOf = (id) => testid(id) + ' .material-symbols-rounded';

const R10_REST_SELECTORS = [
  ...R10_BUTTONS.map(testid),
  ...R10_ICON_BUTTONS.map(iconOf),
  '[data-testid="ds-fields"] .ds-label',
  testid('ds-input'),
  testid('ds-input-invalid'),
  testid('ds-select'),
  testid('ds-textarea'),
  testid('ds-field-error'),
  testid('search'),
  testid('search') + ' .material-symbols-rounded',
  testid('search-input'),
  testid('field') + ' .mat-mdc-text-field-wrapper',
  testid('field-input'),
  testid('field-invalid') + ' .mat-mdc-text-field-wrapper',
  testid('field-invalid-input'),
  testid('field-invalid-error'),
  ...R10_ICON_CHIPS.map(testid),
  ...R10_ICON_CHIPS.map(iconOf),
  testid('chip-dev'),
  testid('type-mark-f'),
  testid('type-mark-at'),
  testid('context-pill'),
  testid('context-pill') + ' .material-symbols-rounded',
  testid('card'),
  testid('avatar'),
  testid('avatar-sized'),
  testid('avatar-img'),
  testid('avatar-img') + ' img',
  ...R10_SEGMENTED.flatMap((id) => [
    testid(id) + ' .ds-segmented',
    testid(id) + ' .ds-segmented button',
  ]),
  ...R10_ICON_SEGMENTED.map((id) => testid(id) + ' .ds-segmented button .material-symbols-rounded'),
];

const R10_DIALOG_SELECTORS = [
  '.ds-dialog .mat-mdc-dialog-surface',
  testid('dialog-title'),
  testid('dialog-content'),
  testid('dialog-actions'),
  testid('dialog-cancel'),
  testid('dialog-confirm'),
];

const R10_HOVER_TARGETS = [
  { selector: testid('btn-primary') },
  { selector: testid('btn-soft') },
  { selector: testid('btn-ghost') },
  { selector: testid('btn-danger') },
  { selector: testid('icon-btn'), icon: true },
  { selector: testid('context-pill'), icon: true },
  { selector: testid('segmented') + ' .ds-segmented button:nth-of-type(1)', icon: true },
  { selector: testid('segmented-tabs') + ' .ds-segmented button:nth-of-type(4)' },
];

// Reached with Tab, in document order, so one pass focuses all of them.
const R10_FOCUS_TARGETS = [
  { selector: testid('btn-primary') },
  { selector: testid('btn-soft') },
  { selector: testid('icon-btn') },
  {
    selector: testid('field-input'),
    container: testid('field') + ' .mat-mdc-text-field-wrapper',
  },
  { selector: testid('ds-input') },
  { selector: testid('ds-select') },
  { selector: testid('ds-textarea') },
  { selector: testid('search-input'), container: testid('search') },
  { selector: testid('context-pill') },
  { selector: testid('segmented') + ' .ds-segmented button:nth-of-type(2)' },
  { selector: testid('plain-button') },
];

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

const assertNoLooseColour = (violations, where) => {
  assert.deepEqual(violations, [], 'loose colours ' + where + ': ' + JSON.stringify(violations));
};

test('R10 a–b: every colour the base components compute at rest is a token, in both themes', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];

    assertNoLooseColour(
      await TOKEN_PROBE.violations(page, R10_REST_SELECTORS),
      'at rest in ' + theme,
    );

    await page.evaluate(() => window.harness.openDialog(true));
    const dialogViolations = await TOKEN_PROBE.violations(page, R10_DIALOG_SELECTORS);
    await page.evaluate(() => window.harness.closeDialog());
    assertNoLooseColour(dialogViolations, 'in the ds-dialog in ' + theme);
  }
});

test('R10 c: the hover, keyboard focus and selected states stay on tokens', async () => {
  for (const theme of THEMES) {
    const { page } = harnesses[theme];

    // The invalid and disabled states are fixtures in a permanent state, so
    // the rest pass above already covers them.
    try {
      for (const hoverTarget of R10_HOVER_TARGETS) {
        const selector = hoverTarget.selector;
        await page.hover(selector);
        await settle(page, selector);
        const selectors = [selector];
        if (hoverTarget.icon) selectors.push(selector + ' .material-symbols-rounded');
        assertNoLooseColour(
          await TOKEN_PROBE.violations(page, selectors),
          'hovering ' + selector + ' in ' + theme,
        );
      }
    } finally {
      await page.mouse.move(0, 0);
    }

    await page.evaluate(() => document.activeElement?.blur());
    for (const focusTarget of R10_FOCUS_TARGETS) {
      assert.ok(
        await tabUntil(page, focusTarget.selector),
        focusTarget.selector + ' is reachable with Tab in ' + theme,
      );
      const selectors = [focusTarget.selector];
      if (focusTarget.container) selectors.push(focusTarget.container);
      assertNoLooseColour(
        await TOKEN_PROBE.violations(page, selectors),
        'focusing ' + focusTarget.selector + ' in ' + theme,
      );
    }

    // Selected: move the selection of the default group and read it again.
    await page.click(testid('segmented') + ' .ds-segmented button:nth-of-type(4)');
    await page.evaluate(() => window.harness.flush());
    assertNoLooseColour(
      await TOKEN_PROBE.violations(page, [
        testid('segmented') + ' .ds-segmented',
        testid('segmented') + ' .ds-segmented button',
      ]),
      'with another option selected in ' + theme,
    );
  }
});

test('R10 d: a loose colour injected on a fixture is reported with its element, property and value', async () => {
  const { page } = harnesses.light;

  try {
    await page.evaluate((selector) => {
      document.querySelector(selector).style.color = '#123456';
    }, testid('btn-soft'));
    // The button transitions its colour, so the injected value reaches the
    // computed style when that transition ends.
    await settle(page, testid('btn-soft'));

    const violations = await TOKEN_PROBE.violations(page, [testid('btn-soft')]);
    assert.deepEqual(
      violations,
      [
        {
          selector: testid('btn-soft'),
          index: 0,
          part: 'element',
          property: 'color',
          value: 'rgb(18, 52, 86)',
        },
      ],
      'the check names the element, the property and the value',
    );
  } finally {
    await page.evaluate((selector) => {
      document.querySelector(selector).style.removeProperty('color');
    }, testid('btn-soft'));
    await settle(page, testid('btn-soft'));
  }

  assertNoLooseColour(
    await TOKEN_PROBE.violations(page, [testid('btn-soft')]),
    'once the injected colour is removed',
  );
});

// ----- P1 — the legacy classes and the Material defaults stay as they are -----

const LEGACY_PROPS = [
  'color',
  'background-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'height',
  'font-size',
  'font-weight',
  'box-shadow',
];

const LEGACY_SELECTORS = [
  '[data-testid="legacy-card"]',
  '[data-testid="legacy-card-header"]',
  '[data-testid="legacy-card-title"]',
  '[data-testid="legacy-icon-btn"]',
  '[data-testid="legacy-icon-btn-danger"]',
  '[data-testid="legacy-icon-btn-muted"]',
  '[data-testid="legacy-badge-F"]',
  '[data-testid="legacy-badge-AT"]',
  '[data-testid="legacy-badge-J"]',
  '[data-testid="legacy-badge-info"]',
  '[data-testid="legacy-badge-gray"]',
  '[data-testid="legacy-field"]',
  '[data-testid="legacy-field-input"]',
];

const LEGACY_DIALOG_SELECTORS = [
  '.mat-mdc-dialog-surface',
  '[data-testid="dialog-title"]',
  '[data-testid="dialog-content"]',
  '[data-testid="dialog-actions"]',
];

const LEGACY_DIALOG_KEYS = LEGACY_DIALOG_SELECTORS.map((selector) => 'dialog ' + selector);

async function snapshotLegacy(page) {
  const read = (selector) =>
    page.evaluate(
      ([target, props]) => {
        const element = document.querySelector(target);
        if (!element) return null;
        const style = getComputedStyle(element);
        const computed = {};
        for (const property of props) computed[property] = style.getPropertyValue(property);
        return computed;
      },
      [selector, LEGACY_PROPS],
    );

  const snapshot = {};
  for (const selector of LEGACY_SELECTORS) {
    snapshot[selector] = await read(selector);
  }

  await page.evaluate(() => window.harness.openDialog(false));
  for (const selector of LEGACY_DIALOG_SELECTORS) {
    snapshot['dialog ' + selector] = await read(selector);
  }
  await page.evaluate(() => window.harness.closeDialog());

  return snapshot;
}

const BASELINE_PATH = resolve(FE_ROOT, 'tests/fixtures/ds-legacy-baseline.json');

test('P1: the legacy classes and the Material defaults compute what they did before', async () => {
  const actual = {};
  for (const theme of THEMES) {
    actual[theme] = await snapshotLegacy(harnesses[theme].page);
  }

  const expectedSelectors = [...LEGACY_SELECTORS, ...LEGACY_DIALOG_KEYS];
  for (const theme of THEMES) {
    for (const selector of expectedSelectors) {
      assert.ok(actual[theme][selector], selector + ' is rendered in ' + theme);
    }
  }

  if (process.env.DS_BASELINE === 'write') {
    mkdirSync(dirname(BASELINE_PATH), { recursive: true });
    writeFileSync(BASELINE_PATH, JSON.stringify(actual, null, 2) + '\n');
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  for (const theme of THEMES) {
    for (const selector of expectedSelectors) {
      assert.deepEqual(
        actual[theme][selector],
        baseline[theme][selector],
        selector + ' in ' + theme,
      );
    }
  }
});
