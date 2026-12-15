// Los módulos y las pantallas que el inicio ofrece a cada rol, según SECTIONS:
// el filtrado por módulo y por superAdminOnly, la pantalla única del calendario
// y las pantallas que todavía no existen.
//
//   node --test tests/home_modules.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const { SECTIONS } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/core/nav-items.ts')).href
);
const { homeModules } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/features/home/home-modules.ts')).href
);

const ALL_MODULES = [
  'dashboard',
  'absences',
  'justifications',
  'student-report',
  'citations',
  'students',
  'calendar',
  'admin',
];

const access = (moduleKeys, isSuperAdmin = false) => ({
  canAccessModule: (key) => isSuperAdmin || moduleKeys === null || moduleKeys.includes(key),
  isSuperAdmin: () => isSuperAdmin,
});

const keys = (modules) => modules.map((module) => module.key);
const labels = (module) => module.screens.map((screen) => screen.label);
const byKey = (modules, key) => modules.find((module) => module.key === key);

test('a role with one module is offered that module and nothing else', () => {
  const modules = homeModules(SECTIONS, access(['dashboard']));

  assert.deepEqual(keys(modules), ['inspectors', 'teachers']);
  assert.deepEqual(labels(byKey(modules, 'inspectors')), ['Dashboard']);
});

test('a screen the role cannot open is not offered', () => {
  const modules = homeModules(SECTIONS, access(['students', 'calendar']));

  assert.deepEqual(keys(modules), ['students', 'teachers', 'calendar']);
  assert.deepEqual(labels(byKey(modules, 'students')), [
    'Administración de estudiantes',
    'Historial',
    'Retirados',
  ]);
});

test('a role without modules is offered no module row', () => {
  const modules = homeModules(SECTIONS, access([]));

  assert.deepEqual(keys(modules), ['teachers']);
});

test('the platform screens are offered to a superadmin only', () => {
  const admin = byKey(homeModules(SECTIONS, access(ALL_MODULES)), 'admin');
  const superadmin = byKey(homeModules(SECTIONS, access(ALL_MODULES, true)), 'admin');

  assert.equal(admin.screens.length, 7);
  assert.equal(
    admin.screens.some((screen) => screen.label === 'Instituciones'),
    false,
  );
  assert.equal(
    admin.screens.some((screen) => screen.label === 'Eventos de plataforma'),
    false,
  );
  assert.equal(superadmin.screens.length, 9);
  assert.ok(superadmin.screens.some((screen) => screen.label === 'Instituciones'));
  assert.ok(superadmin.screens.some((screen) => screen.label === 'Eventos de plataforma'));
});

test('a superadmin is offered every screen of every module', () => {
  const modules = homeModules(SECTIONS, access([], true));

  assert.deepEqual(keys(modules), ['students', 'inspectors', 'teachers', 'calendar', 'admin']);
});

test('the calendar is offered as a single screen that opens the calendar', () => {
  const calendar = byKey(homeModules(SECTIONS, access(ALL_MODULES)), 'calendar');

  assert.equal(calendar.screens.length, 1);
  assert.deepEqual(labels(calendar), ['Abrir el calendario']);
  assert.equal(calendar.screens[0].route, '/calendar');
  assert.equal(calendar.screens[0].available, true);
});

test('a module whose screens do not exist yet is upcoming and has no entry', () => {
  const teachers = byKey(homeModules(SECTIONS, access(ALL_MODULES)), 'teachers');

  assert.equal(teachers.upcoming, true);
  assert.equal(teachers.entry, null);
  assert.deepEqual(labels(teachers), [
    'Dashboard',
    'Manejo de faltas y atrasos',
    'Calificaciones',
    'Manejo de citaciones',
    'Ingreso de novedades',
  ]);
  assert.deepEqual(
    teachers.screens.map((screen) => screen.available),
    [false, false, false, false, false],
  );
});

test('the entry of a module is its first available screen, with its query params', () => {
  const modules = homeModules(SECTIONS, access(ALL_MODULES));

  assert.deepEqual(byKey(modules, 'students').entry, {
    route: '/students/manage',
    icon: 'groups',
    label: 'Administración de estudiantes',
    queryParams: null,
    available: true,
  });
  assert.deepEqual(byKey(modules, 'admin').entry.queryParams, { tab: 'users' });
});
