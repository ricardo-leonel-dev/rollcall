// The tabs of the administration of absences: which ones each role sees,
// which one a link in the address bar opens, and when the history of the
// voice records is asked for.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/withdrawal_stats_panel.test.mjs. The helpers are imported straight
// from their TypeScript source with Node's type stripping.
//
//   node --test tests/absences_tabs.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const {
  ABSENCES_TABS,
  ABSENCES_TABS_IN_DEVELOPMENT,
  absencesDefaultTab,
  absencesTabAt,
  absencesTabIndex,
  absencesTabOpensVoiceHistory,
  absencesVisibleTabs,
  resolveAbsencesTab,
} = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/features/absences/absences-tabs.util.ts')).href
);

const superadmin = absencesVisibleTabs(true);
const staff = absencesVisibleTabs(false);

// ----- The tabs each role sees -----

test('a user who is not a superadmin sees only Manual and Listado', () => {
  assert.deepEqual(staff, ['manual', 'listado']);
});

test('the superadmin sees the five tabs, with the list in the middle', () => {
  assert.deepEqual(superadmin, ['foto', 'manual', 'voz', 'listado', 'historial']);
  assert.equal(superadmin.length, ABSENCES_TABS.length);
});

test('the functions in development are the ones only the superadmin sees', () => {
  assert.deepEqual([...ABSENCES_TABS_IN_DEVELOPMENT].sort(), ['foto', 'historial', 'voz']);
  for (const tab of ABSENCES_TABS_IN_DEVELOPMENT) {
    assert.ok(superadmin.includes(tab), `the superadmin sees ${tab}`);
    assert.ok(!staff.includes(tab), `a user who is not a superadmin does not see ${tab}`);
  }
});

test('each role lands on the first of the tabs it sees', () => {
  assert.equal(absencesDefaultTab(staff), 'manual');
  assert.equal(absencesDefaultTab(superadmin), 'foto');
});

// ----- The tab a link opens -----

const legacyLinkCases = [
  { name: 'the photo tab', raw: '0', superadmin: 'foto', staff: 'manual' },
  { name: 'the manual tab', raw: '1', superadmin: 'manual', staff: 'manual' },
  { name: 'the voice tab', raw: '2', superadmin: 'voz', staff: 'manual' },
  { name: 'the list tab', raw: '3', superadmin: 'listado', staff: 'listado' },
  { name: 'the history tab', raw: '4', superadmin: 'historial', staff: 'manual' },
];

for (const { name, raw, superadmin: expectedSuperadmin, staff: expectedStaff } of legacyLinkCases) {
  test(`a link saved with the old position of ${name} opens the tab for both roles`, () => {
    assert.equal(resolveAbsencesTab(raw, superadmin), expectedSuperadmin);
    assert.equal(resolveAbsencesTab(raw, staff), expectedStaff);
  });
}

test('a link written with the name of a tab opens it for both roles', () => {
  for (const tab of ABSENCES_TABS) {
    assert.equal(resolveAbsencesTab(tab, superadmin), tab);
    assert.equal(resolveAbsencesTab(tab, staff), staff.includes(tab) ? tab : 'manual');
  }
});

const unknownValues = ['9', '-1', '1.5', 'abc', '', 'Listado', ' foto ', null];

for (const raw of unknownValues) {
  test(`a link with the value ${JSON.stringify(raw)} opens Manual without failing`, () => {
    assert.equal(resolveAbsencesTab(raw, superadmin), 'manual');
    assert.equal(resolveAbsencesTab(raw, staff), 'manual');
  });
}

// ----- The position of a tab among the visible ones -----

test('the jump to the list lands on Listado for both roles', () => {
  assert.equal(absencesTabIndex(superadmin, 'listado'), 3);
  assert.equal(absencesTabIndex(staff, 'listado'), 1);
  assert.equal(absencesTabAt(superadmin, absencesTabIndex(superadmin, 'listado')), 'listado');
  assert.equal(absencesTabAt(staff, absencesTabIndex(staff, 'listado')), 'listado');
});

test('the position of a tab that is not visible is the one of Manual', () => {
  assert.equal(absencesTabIndex(staff, 'foto'), absencesTabIndex(staff, 'manual'));
  assert.equal(absencesTabIndex(staff, 'voz'), absencesTabIndex(staff, 'manual'));
  assert.equal(absencesTabIndex(staff, 'historial'), absencesTabIndex(staff, 'manual'));
});

test('a position outside the visible tabs is read as Manual', () => {
  assert.equal(absencesTabAt(superadmin, 4), 'historial');
  assert.equal(absencesTabAt(superadmin, 5), 'manual');
  assert.equal(absencesTabAt(superadmin, -1), 'manual');
  assert.equal(absencesTabAt(staff, 1), 'listado');
  assert.equal(absencesTabAt(staff, 2), 'manual');
  assert.equal(absencesTabAt(staff, 4), 'manual');
});

// ----- The history of the voice records -----

test('a user who is not a superadmin never opens the history of the voice records', () => {
  for (const tab of [...ABSENCES_TABS, 'manual']) {
    assert.equal(absencesTabOpensVoiceHistory(tab, staff), false, tab);
  }
});

test('the superadmin opens the history of the voice records only on the history tab', () => {
  for (const tab of ABSENCES_TABS) {
    assert.equal(absencesTabOpensVoiceHistory(tab, superadmin), tab === 'historial', tab);
  }
});
