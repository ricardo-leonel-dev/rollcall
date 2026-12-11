// The pure helper behind the editing of the roles: the protected role, the
// payload of a role save and the reading of a refused write.
//
// What each role SEES on the screen is not asserted here — that needs a
// browser. The evidence of what the superadmin and the other roles see is
// collected by a Playwright run against the real build and the real backend.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/academic_year_course_delete_superadmin_ui.test.mjs. The helper is
// imported straight from its TypeScript source with Node's type stripping.
//
//   node --test tests/roles_editing_superadmin_only_ui.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const roleUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/role-permissions.util.ts')).href
);

const {
  GENERIC_ROLE_ERROR,
  PROTECTED_ROLE_NAME_HINT,
  SUPERADMIN_ROLE_NAME,
  isProtectedRoleName,
  roleFailureMessage,
  rolePayload,
} = roleUtil;

// ----- the protected role -----

test('the superadmin role is the protected one', () => {
  assert.equal(SUPERADMIN_ROLE_NAME, 'superadmin');
});

test('the protected role is recognized in any casing and with spaces around', () => {
  for (const name of ['superadmin', 'SuperAdmin', ' superadmin ', 'SUPERADMIN']) {
    assert.equal(isProtectedRoleName(name), true, `${name} is the protected role`);
  }
});

test('any other role is not protected', () => {
  for (const name of ['admin', 'rector', 'superadmin2', 'super admin', 'inspector_bloque', '']) {
    assert.equal(isProtectedRoleName(name), false, `${name} can be renamed`);
  }
  assert.equal(isProtectedRoleName(null), false);
  assert.equal(isProtectedRoleName(undefined), false);
});

test('the reason why the role cannot be renamed is shown', () => {
  assert.match(PROTECTED_ROLE_NAME_HINT, /superadmin/);
  assert.match(PROTECTED_ROLE_NAME_HINT, /no se puede renombrar/);
});

// ----- the payload of a role save -----

test('a protected role is never renamed', () => {
  assert.deepEqual(rolePayload('superadmin', 'la descripción', true), {
    description: 'la descripción',
  });
});

test('any other role is saved with its name', () => {
  assert.deepEqual(rolePayload('rector', 'la descripción', false), {
    name: 'rector',
    description: 'la descripción',
  });
});

test('a role without description is saved without one', () => {
  assert.deepEqual(rolePayload('rector', null, false), { name: 'rector', description: null });
});

// ----- the reason of the backend is the one the user reads -----

const FORBIDDEN = 'Solo un superadmin puede modificar roles y permisos';
const RESERVED = 'El nombre superadmin está reservado';
const PROTECTED = 'El rol superadmin no se puede modificar ni eliminar';

const refused = (status, message) => ({ status, error: { error: message } });

test('a refused write shows the reason of the backend', () => {
  assert.equal(roleFailureMessage(refused(403, FORBIDDEN)), FORBIDDEN);
  assert.equal(roleFailureMessage(refused(409, RESERVED)), RESERVED);
  assert.equal(roleFailureMessage(refused(409, PROTECTED)), PROTECTED);
});

test('the reason of the backend is shown as it comes, not shortened', () => {
  assert.equal(roleFailureMessage(refused(403, FORBIDDEN)), refused(403, FORBIDDEN).error.error);
});

test('a failure without a reason falls back to the generic message', () => {
  assert.equal(roleFailureMessage({ status: 500 }), GENERIC_ROLE_ERROR);
  assert.equal(roleFailureMessage({ status: 403, error: {} }), GENERIC_ROLE_ERROR);
  assert.equal(roleFailureMessage({ status: 403, error: { error: '   ' } }), GENERIC_ROLE_ERROR);
  assert.equal(roleFailureMessage(new Error('network down')), GENERIC_ROLE_ERROR);
  assert.equal(roleFailureMessage(undefined), GENERIC_ROLE_ERROR);
});

test('another message can be used as the fallback', () => {
  assert.equal(
    roleFailureMessage({ status: 500 }, 'Error al guardar los permisos'),
    'Error al guardar los permisos',
  );
});
