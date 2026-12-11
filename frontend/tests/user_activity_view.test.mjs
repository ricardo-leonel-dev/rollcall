// The activity of one user, seen from the administration: what the user did,
// what was changed on the account, and the accesses to it.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/platform_audit_events_view.test.mjs. The helpers are imported
// straight from their TypeScript source with Node's type stripping.
//
// What the user SEES on the screen is not asserted here — that needs a
// browser. What is asserted here is the decision behind it: the names of the
// events, what a change of a user says, the address of a page, the options of
// the filters, the refusals, and the shape of the screen that asks for them.
//
//   node --test tests/user_activity_view.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const auditUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/audit-event.util.ts')).href
);

const userUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/user-audit-event.util.ts')).href
);

const {
  ACCESS_EVENT_LABELS,
  AUDIT_EVENT_LABELS,
  auditAccessDetails,
  auditChangeSummary,
  auditEventLabel,
  auditFieldLabel,
  DATA_EVENT_LABELS,
  USER_ACTIVITY_TYPE_GROUPS,
  USER_ACCESS_EVENT_TYPES,
  USER_ACCESSES_TYPE_OPTIONS,
  USER_CHANGE_EVENT_TYPES,
  USER_CHANGES_TYPE_OPTIONS,
  USER_EVENT_LABELS,
} = auditUtil;
const {
  USER_AUDIT_TABS,
  USER_EVENTS_EMPTY_TEXT,
  USER_EVENTS_PAGE_SIZE,
  courseValueLabels,
  moduleValueLabels,
  userAccessesUrl,
  userActivityUrl,
  userChangesUrl,
  userEventsErrorMessage,
  userEventsUrl,
} = userUtil;
const { MODULE_TREE } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/core/nav-items.ts')).href
);
const permissionUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/permission.util.ts')).href
);
const { loadOwnReadPermission } = permissionUtil;

const adminSource = readFileSync(
  resolve(FE_ROOT, 'src/app/features/admin/admin.component.ts'),
  'utf8',
);

const listSource = readFileSync(
  resolve(FE_ROOT, 'src/app/shared/components/audit-events-list/audit-events-list.component.ts'),
  'utf8',
);
const panelSource = readFileSync(
  resolve(FE_ROOT, 'src/app/features/admin/user-audit-events-panel.component.ts'),
  'utf8',
);
const dialogSource = readFileSync(
  resolve(FE_ROOT, 'src/app/features/admin/user-activity-dialog.component.ts'),
  'utf8',
);

// ----- Helpers -----

// The body of a method of a component, read from its signature to the end of
// its body. The Angular components carry decorators, so they cannot be
// imported here; their source is read as text. The signature is looked for
// at the indentation of the class body, so a call in the template is not
// mistaken for the method itself.
function readMethod(source, signature) {
  const marker = `\n  ${signature}`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${signature} exists`);
  const end = source.indexOf('\n  }\n', start);
  assert.notEqual(end, -1, `${signature} has a body`);
  return source.slice(start, end);
}

// ----- The events of a user are named -----

test('the events of a user are named in Spanish', () => {
  assert.deepEqual(USER_EVENT_LABELS, {
    UserCreated: 'Usuario creado',
    UserUpdated: 'Usuario actualizado',
    UserDeleted: 'Usuario eliminado',
    UserCoursesChanged: 'Cursos asignados cambiados',
    UserModulesChanged: 'Módulos cambiados',
    UserMessageTemplateChanged: 'Plantilla de mensaje cambiada',
  });
});

test('the events of data are named in Spanish', () => {
  assert.deepEqual(DATA_EVENT_LABELS, {
    ExcelExported: 'Reporte exportado a Excel',
    RosterImported: 'Nómina importada',
  });
});

test('the name of a user event is the one the screen shows', () => {
  for (const [eventType, label] of Object.entries(USER_EVENT_LABELS)) {
    assert.equal(auditEventLabel(eventType), label);
  }
});

test('the name of a data event is the one the screen shows', () => {
  for (const [eventType, label] of Object.entries(DATA_EVENT_LABELS)) {
    assert.equal(auditEventLabel(eventType), label);
  }
});

test('the names of the trail of a student are not touched', () => {
  const names = Object.keys(AUDIT_EVENT_LABELS);
  assert.equal(names.includes('UserCreated'), false);
  assert.equal(names.includes('ExcelExported'), false);
  assert.equal(names.length, 16);
});

test('the names of the accesses are not touched', () => {
  assert.deepEqual(ACCESS_EVENT_LABELS, {
    LoginSucceeded: 'Inicio de sesión exitoso',
    LoginFailed: 'Inicio de sesión fallido',
    LoginRateLimited: 'Inicio de sesión bloqueado',
  });
  assert.equal(auditEventLabel('AbsenceRecorded'), 'Falta registrada');
  assert.equal(auditEventLabel('JustificationCreated'), 'Justificación creada');
});

test('an event nobody knows is named as a generic audit event', () => {
  assert.equal(auditEventLabel('SomethingElse'), 'Evento de auditoría');
});

// ----- What a change of a user says -----

// The rows of a change, read the way the screen draws them: one line per
// field, with the arrow between the two sides.
function changeRows(summary) {
  return summary.changes.map((change) => {
    if (summary.kind === 'created') return `${change.label}: ${change.after}`;
    if (summary.kind === 'deleted') return `${change.label}: ${change.before}`;
    return change.before === null
      ? `${change.label}: ${change.after}`
      : `${change.label}: ${change.before} → ${change.after}`;
  });
}

const userSnapshot = {
  id: 7,
  username: 'jperez',
  fullName: 'J. Pérez',
  email: 'jperez@colegio.edu',
  roleId: 3,
  roleName: 'Docente',
  institutionId: 2,
  isActive: true,
  title: 'Lic.',
  signatureLabel: 'Firma',
};

const courseLabels = { courseIds: { 3: '8vo A', 9: '9no B' } };
const moduleLabels = { moduleKeys: { absences: 'Inasistencias' } };

const changeCases = [
  {
    name: 'a created user shows the fields that were filled in',
    payload: { before: null, after: { ...userSnapshot } },
    options: { entityType: 'user' },
    expected: [
      'Usuario: jperez',
      'Nombre: J. Pérez',
      'Correo: jperez@colegio.edu',
      'Rol: Docente',
      'Usuario activo: Sí',
      'Título: Lic.',
      'Firma: Firma',
    ],
  },
  {
    name: 'the role of a user is shown by its name, not by its id',
    payload: {
      before: { roleId: 3, roleName: 'Docente' },
      after: { roleId: 5, roleName: 'Rector' },
    },
    options: { entityType: 'user' },
    expected: ['Rol: Docente → Rector'],
  },
  {
    name: 'a changed password is said without its old value',
    payload: {
      before: { username: 'jperez' },
      after: { username: 'jperez' },
      passwordChanged: true,
    },
    options: { entityType: 'user' },
    expected: ['Contraseña: Cambiada'],
  },
  {
    name: 'a user that was deactivated says so',
    payload: {
      before: { isActive: true },
      after: { isActive: false },
      passwordChanged: false,
    },
    options: { entityType: 'user' },
    expected: ['Usuario activo: Sí → No'],
  },
  {
    name: 'the courses of a user are shown by name',
    payload: {
      before: { academicYearId: 1, courseIds: [3] },
      after: { academicYearId: 1, courseIds: [3, 9] },
    },
    options: { entityType: 'user', valueLabels: courseLabels },
    expected: ['Cursos: 8vo A → 8vo A, 9no B'],
  },
  {
    name: 'a course nobody knows is shown as its number',
    payload: {
      before: { courseIds: [3] },
      after: { courseIds: [3, 44] },
    },
    options: { entityType: 'user', valueLabels: courseLabels },
    expected: ['Cursos: 8vo A → 8vo A, 44'],
  },
  {
    name: 'the modules of a user are shown by name',
    payload: {
      before: { moduleKeys: [] },
      after: { moduleKeys: ['absences'] },
    },
    options: { entityType: 'user', valueLabels: moduleLabels },
    expected: ['Módulos: — → Inasistencias'],
  },
  {
    name: 'the message template of a user is shown, its key is not',
    payload: {
      before: { actionKey: 'ausencia_justificada', template: 'Hola' },
      after: { actionKey: 'ausencia_justificada', template: null },
    },
    options: { entityType: 'user' },
    expected: ['Plantilla: Hola → —'],
  },
  {
    name: 'a deleted user shows the fields that went away',
    payload: { before: { ...userSnapshot }, after: null },
    options: { entityType: 'user' },
    expected: [
      'Usuario: jperez',
      'Nombre: J. Pérez',
      'Correo: jperez@colegio.edu',
      'Rol: Docente',
      'Usuario activo: Sí',
      'Título: Lic.',
      'Firma: Firma',
    ],
  },
];

for (const { name, payload, options, expected } of changeCases) {
  test(`what a change of a user says: ${name}`, () => {
    const summary = auditChangeSummary(payload, options);
    assert.deepEqual(changeRows(summary), expected);
  });
}

test('a user event never shows the ids nobody reads', () => {
  const summary = auditChangeSummary(
    { before: null, after: { ...userSnapshot } },
    { entityType: 'user' },
  );
  const fields = summary.changes.map((change) => change.field);
  assert.equal(fields.includes('id'), false);
  assert.equal(fields.includes('roleId'), false);
  assert.equal(fields.includes('institutionId'), false);
});

test('an event of another record keeps its own name for the active flag', () => {
  const summary = auditChangeSummary(
    { before: { isActive: true }, after: { isActive: false } },
    { entityType: 'enrollment' },
  );
  assert.deepEqual(changeRows(summary), ['Matrícula activa: Sí → No']);
});

test('a change of another record is not touched by the options of a user', () => {
  const summary = auditChangeSummary({ before: { isActive: true }, after: { isActive: false } });
  assert.deepEqual(changeRows(summary), ['Matrícula activa: Sí → No']);
  assert.equal(summary.kind, 'updated');
});

test('the name of a field of a user is said in the words of the school', () => {
  assert.equal(auditFieldLabel('username', 'user'), 'Usuario');
  assert.equal(auditFieldLabel('fullName', 'user'), 'Nombre');
  assert.equal(auditFieldLabel('email', 'user'), 'Correo');
  assert.equal(auditFieldLabel('roleName', 'user'), 'Rol');
  assert.equal(auditFieldLabel('isActive', 'user'), 'Usuario activo');
  assert.equal(auditFieldLabel('title', 'user'), 'Título');
  assert.equal(auditFieldLabel('signatureLabel', 'user'), 'Firma');
  assert.equal(auditFieldLabel('courseIds', 'user'), 'Cursos');
  assert.equal(auditFieldLabel('moduleKeys', 'user'), 'Módulos');
  assert.equal(auditFieldLabel('actionKey', 'user'), 'Mensaje');
  assert.equal(auditFieldLabel('template', 'user'), 'Plantilla');
  assert.equal(auditFieldLabel('isActive', 'enrollment'), 'Matrícula activa');
  assert.equal(auditFieldLabel('isActive'), 'Matrícula activa');
});

// ----- The list of events shows what a change says -----

test('the list of events takes the names of the values it shows', () => {
  assert.match(listSource, /valueLabels = input<AuditValueLabels>\(\{\}\)/);
  assert.match(listSource, /import type \{ AuditValueLabels \}/);
});

test('the list of events says which record the event is about', () => {
  assert.match(
    listSource,
    /auditChangeSummary\(event\.payload,\s*\{\s*entityType: event\.entityType,\s*valueLabels: this\.valueLabels\(\),?\s*\}\)/,
  );
});

test('a change without a previous value is shown as its value alone', () => {
  assert.match(listSource, /@if \(row\.updated && change\.before !== null\)/);
  assert.match(listSource, /value: change\.before \?\? change\.after/);
});

test('the list of events keeps its own empty text and its own retry', () => {
  assert.match(listSource, /emptyText = input\('Sin eventos de auditoría para esta matrícula'\)/);
  assert.match(listSource, /canRetry = input\(true\)/);
});

// ----- The address of a page -----

const noUserFilters = { eventType: null, dateFrom: null, dateTo: null };

const urlCases = [
  {
    name: 'the first page of the activity asks for what the user did',
    url: userActivityUrl(7, noUserFilters, null, 50),
    expected: '/api/audit-events?actor_user_id=7&limit=50',
  },
  {
    name: 'the next page of the activity asks for what came before',
    url: userActivityUrl(7, noUserFilters, 900, 50),
    expected: '/api/audit-events?actor_user_id=7&limit=50&before_id=900',
  },
  {
    name: 'the filters of the activity travel together, in order',
    url: userActivityUrl(
      7,
      { eventType: 'AbsenceRecorded', dateFrom: '2026-12-01', dateTo: '2026-12-07' },
      null,
      50,
    ),
    expected:
      '/api/audit-events?actor_user_id=7&limit=50&event_type=AbsenceRecorded&date_from=2026-12-01&date_to=2026-12-07',
  },
  {
    name: 'the first page of the changes asks for what was changed on the user',
    url: userChangesUrl(7, noUserFilters, null, 50),
    expected: '/api/audit-events?entity_type=user&entity_id=7&limit=50',
  },
  {
    name: 'the next page of the changes asks for what came before',
    url: userChangesUrl(7, noUserFilters, 900, 50),
    expected: '/api/audit-events?entity_type=user&entity_id=7&limit=50&before_id=900',
  },
  {
    name: 'the filters of the changes travel with the user',
    url: userChangesUrl(
      7,
      { eventType: 'UserCoursesChanged', dateFrom: '2026-12-01', dateTo: null },
      null,
      50,
    ),
    expected:
      '/api/audit-events?entity_type=user&entity_id=7&limit=50&event_type=UserCoursesChanged&date_from=2026-12-01',
  },
  {
    name: 'the first page of the accesses asks for what entered the account',
    url: userAccessesUrl(7, noUserFilters, null, 50),
    expected: '/api/audit-events?entity_type=access&entity_id=7&limit=50',
  },
  {
    name: 'the next page of the accesses asks for what came before',
    url: userAccessesUrl(7, noUserFilters, 900, 50),
    expected: '/api/audit-events?entity_type=access&entity_id=7&limit=50&before_id=900',
  },
  {
    name: 'the filters of the accesses travel with the user',
    url: userAccessesUrl(
      7,
      { eventType: 'LoginFailed', dateFrom: '2026-12-01', dateTo: '2026-12-07' },
      null,
      50,
    ),
    expected:
      '/api/audit-events?entity_type=access&entity_id=7&limit=50&event_type=LoginFailed&date_from=2026-12-01&date_to=2026-12-07',
  },
];

for (const { name, url, expected } of urlCases) {
  test(`the address of a page: ${name}`, () => {
    assert.equal(url, expected);
  });
}

test('the page of the activity never asks for the events of an enrollment', () => {
  const url = userActivityUrl(7, noUserFilters, null, 50);
  assert.doesNotMatch(url, /enrollment_id/);
  assert.doesNotMatch(url, /scope/);
  assert.doesNotMatch(url, /entity_type/);
  assert.doesNotMatch(url, /entity_id/);
});

test('the page of the changes never asks for the events of an enrollment', () => {
  const url = userChangesUrl(7, noUserFilters, null, 50);
  assert.doesNotMatch(url, /enrollment_id/);
  assert.doesNotMatch(url, /scope/);
  assert.doesNotMatch(url, /actor_user_id/);
});

test('the page of the accesses never asks for the events of an enrollment', () => {
  const url = userAccessesUrl(7, noUserFilters, null, 50);
  assert.doesNotMatch(url, /enrollment_id/);
  assert.doesNotMatch(url, /scope/);
  assert.doesNotMatch(url, /actor_user_id/);
});

test('the page of the activity holds fifty events, like the trail of a student', () => {
  assert.equal(USER_EVENTS_PAGE_SIZE, 50);
});

test('each tab asks for its own list', () => {
  const filters = { eventType: null, dateFrom: null, dateTo: null };
  assert.equal(
    userEventsUrl('activity', 7, filters, null, 50),
    userActivityUrl(7, filters, null, 50),
  );
  assert.equal(
    userEventsUrl('changes', 7, filters, null, 50),
    userChangesUrl(7, filters, null, 50),
  );
  assert.equal(
    userEventsUrl('accesses', 7, filters, null, 50),
    userAccessesUrl(7, filters, null, 50),
  );
});

// ----- The types of event each list offers -----

test('the changes of a user are offered one by one', () => {
  assert.deepEqual(USER_CHANGE_EVENT_TYPES, [
    'UserCreated',
    'UserUpdated',
    'UserDeleted',
    'UserCoursesChanged',
    'UserModulesChanged',
    'UserMessageTemplateChanged',
  ]);
});

test('the list of changes offers every event of a user and nothing else', () => {
  assert.deepEqual(USER_CHANGES_TYPE_OPTIONS, [
    { value: null, label: 'Todos' },
    { value: 'UserCreated', label: 'Usuario creado' },
    { value: 'UserUpdated', label: 'Usuario actualizado' },
    { value: 'UserDeleted', label: 'Usuario eliminado' },
    { value: 'UserCoursesChanged', label: 'Cursos asignados cambiados' },
    { value: 'UserModulesChanged', label: 'Módulos cambiados' },
    { value: 'UserMessageTemplateChanged', label: 'Plantilla de mensaje cambiada' },
  ]);
});

test('the accesses of a user are the logins that targeted the account', () => {
  assert.deepEqual(USER_ACCESS_EVENT_TYPES, ['LoginSucceeded', 'LoginFailed']);
  assert.deepEqual(USER_ACCESSES_TYPE_OPTIONS, [
    { value: null, label: 'Todos' },
    { value: 'LoginSucceeded', label: 'Inicio de sesión exitoso' },
    { value: 'LoginFailed', label: 'Inicio de sesión fallido' },
  ]);
});

test('the list of accesses never offers a blocked attempt', () => {
  const values = USER_ACCESSES_TYPE_OPTIONS.map((option) => option.value);
  assert.equal(values.includes('LoginRateLimited'), false);
});

test('the activity of a user is offered by area', () => {
  assert.deepEqual(
    USER_ACTIVITY_TYPE_GROUPS.map((group) => group.label),
    ['Faltas', 'Justificaciones', 'Citaciones', 'Matrículas y retiros', 'Usuarios', 'Datos'],
  );
});

test('the areas of the activity hold the events that belong to them', () => {
  const members = Object.fromEntries(
    USER_ACTIVITY_TYPE_GROUPS.map((group) => [
      group.label,
      group.options.map((option) => option.value),
    ]),
  );
  assert.deepEqual(members['Faltas'], ['AbsenceRecorded', 'AbsenceUpdated', 'AbsenceDeleted']);
  assert.deepEqual(members['Justificaciones'], [
    'JustificationCreated',
    'JustificationUpdated',
    'JustificationDeleted',
  ]);
  assert.deepEqual(members['Citaciones'], [
    'CitationCreated',
    'CitationUpdated',
    'CitationClosed',
    'CitationDeleted',
  ]);
  assert.deepEqual(members['Matrículas y retiros'], [
    'EnrollmentCreated',
    'EnrollmentUpdated',
    'EnrollmentDeleted',
    'StudentWithdrawn',
    'StudentReinstated',
    'WithdrawalVisibilityChanged',
  ]);
  assert.deepEqual(members['Usuarios'], [...USER_CHANGE_EVENT_TYPES]);
  assert.deepEqual(members['Datos'], ['ExcelExported', 'RosterImported']);
});

test('the activity of a user never offers an access', () => {
  const values = USER_ACTIVITY_TYPE_GROUPS.flatMap((group) =>
    group.options.map((option) => option.value),
  );
  assert.equal(values.includes('LoginSucceeded'), false);
  assert.equal(values.includes('LoginFailed'), false);
  assert.equal(values.includes('LoginRateLimited'), false);
  const groups = USER_ACTIVITY_TYPE_GROUPS.map((group) => group.label);
  assert.equal(groups.includes('Accesos'), false);
});

test('every offered event is named the way the screen names it', () => {
  const options = [
    ...USER_CHANGES_TYPE_OPTIONS,
    ...USER_ACCESSES_TYPE_OPTIONS,
    ...USER_ACTIVITY_TYPE_GROUPS.flatMap((group) => group.options),
  ];
  for (const option of options) {
    if (option.value === null) continue;
    assert.equal(
      option.label,
      auditEventLabel(option.value),
      `${option.value} is named as it is shown`,
    );
  }
});

// ----- The refusals -----

const refusalCases = [
  {
    tab: 'activity',
    status: 403,
    message: 'No tienes acceso a la auditoría de toda la institución.',
    canRetry: false,
  },
  {
    tab: 'activity',
    status: 400,
    message: 'Los filtros no son válidos. Revisa las fechas y el tipo de evento.',
    canRetry: false,
  },
  {
    tab: 'activity',
    status: 500,
    message: 'No se pudo cargar la actividad del usuario.',
    canRetry: true,
  },
  {
    tab: 'activity',
    status: 0,
    message: 'No se pudo cargar la actividad del usuario.',
    canRetry: true,
  },
  {
    tab: 'changes',
    status: 403,
    message: 'No tienes acceso a la auditoría de toda la institución.',
    canRetry: false,
  },
  {
    tab: 'changes',
    status: 400,
    message: 'Los filtros no son válidos. Revisa las fechas y el tipo de evento.',
    canRetry: false,
  },
  {
    tab: 'changes',
    status: 500,
    message: 'No se pudieron cargar los cambios del usuario.',
    canRetry: true,
  },
  {
    tab: 'changes',
    status: 0,
    message: 'No se pudieron cargar los cambios del usuario.',
    canRetry: true,
  },
  {
    tab: 'accesses',
    status: 403,
    message: 'No tienes acceso a la auditoría de toda la institución.',
    canRetry: false,
  },
  {
    tab: 'accesses',
    status: 400,
    message: 'Los filtros no son válidos. Revisa las fechas y el tipo de evento.',
    canRetry: false,
  },
  {
    tab: 'accesses',
    status: 500,
    message: 'No se pudieron cargar los accesos del usuario.',
    canRetry: true,
  },
  {
    tab: 'accesses',
    status: 0,
    message: 'No se pudieron cargar los accesos del usuario.',
    canRetry: true,
  },
];

for (const { tab, status, message, canRetry } of refusalCases) {
  test(`the refusal of a ${status} in the ${tab} list: ${message}`, () => {
    assert.deepEqual(userEventsErrorMessage(tab, status), { message, canRetry });
  });
}

// ----- The empty lists -----

test('each list says what it has not found', () => {
  assert.deepEqual(USER_EVENTS_EMPTY_TEXT, {
    activity: 'Este usuario no tiene actividad registrada para estos filtros.',
    changes: 'No hay cambios registrados sobre este usuario para estos filtros.',
    accesses: 'No hay accesos registrados de este usuario para estos filtros.',
  });
});

// ----- The names of the values -----

test('the courses of a user are said by their full name', () => {
  const labels = courseValueLabels([
    { id: 3, name: '8vo', fullName: '8vo A' },
    { id: 9, name: '9no', fullName: null },
  ]);
  assert.equal(labels['3'], '8vo A');
  assert.equal(labels['9'], '9no');
});

test('the modules of a user are said by their name', () => {
  const labels = moduleValueLabels(MODULE_TREE);
  assert.equal(labels['absences'], 'Inasistencias');
  assert.equal(labels['absences:manual'], 'Entrada manual');
  assert.equal(labels['admin:users'], 'Usuarios');
});

// ----- What an access says -----

// The rows of an access, read as the screen shows them.
const accessRows = (event) =>
  auditAccessDetails(event).map((detail) => `${detail.label}: ${detail.value}`);

// An event of the trail, with the fields the access details read.
const accessEvent = (over = {}) => ({
  id: 1,
  eventType: 'LoginFailed',
  entityType: 'access',
  entityId: 7,
  actorUserId: null,
  actorUsername: null,
  actorName: null,
  payload: {},
  occurredAt: '2026-12-08T10:00:00.000Z',
  ...over,
});

test('a refused attempt says who was tried, why, and where it came from', () => {
  const rows = accessRows(
    accessEvent({
      payload: { username: 'jperez', reason: 'wrong_password', ip: '10.0.0.5', userAgent: 'UA' },
    }),
  );
  assert.deepEqual(rows, [
    'Usuario: jperez',
    'Motivo: Contraseña incorrecta',
    'IP: 10.0.0.5',
    'Navegador: UA',
  ]);
});

test('a refused attempt of a disabled account says so', () => {
  const rows = accessRows(
    accessEvent({
      payload: { username: 'jperez', reason: 'inactive_user', ip: '10.0.0.5', userAgent: 'UA' },
    }),
  );
  assert.equal(rows[1], 'Motivo: Usuario inactivo');
});

test('a successful login says who entered and where from, without a reason', () => {
  const rows = accessRows(
    accessEvent({
      eventType: 'LoginSucceeded',
      actorUserId: 7,
      actorUsername: 'jperez',
      payload: { ip: '10.0.0.5', userAgent: 'UA' },
    }),
  );
  assert.deepEqual(rows, ['Usuario: jperez', 'IP: 10.0.0.5', 'Navegador: UA']);
});

test('an access that failed has no actor in the list', () => {
  assert.match(listSource, /showActor: !\(access\.length && event\.actorUserId === null\)/);
  assert.match(listSource, /@if \(row\.showActor\)/);
});

// ----- The panel that asks for the events of a user -----

test('the panel of the activity of a user is a panel of the administration', () => {
  assert.match(panelSource, /selector: 'app-user-audit-events-panel'/);
  assert.match(panelSource, /standalone: true/);
  assert.match(panelSource, /changeDetection: ChangeDetectionStrategy\.OnPush/);
});

test('the panel shows the list of the trail', () => {
  assert.match(panelSource, /<app-audit-events-list/);
  assert.match(panelSource, /\[events\]="events\(\)"/);
  assert.match(panelSource, /\[hasMore\]="nextBeforeId\(\) !== null"/);
  assert.match(panelSource, /\(loadMore\)="loadMore\(\)"/);
  assert.match(panelSource, /\(retry\)="retry\(\)"/);
  assert.match(panelSource, /\[emptyText\]="emptyText\(\)"/);
});

test('a filter of the panel asks for the list again', () => {
  for (const handler of ['onEventTypeChange', 'onDateFromChange', 'onDateToChange']) {
    const body = readMethod(panelSource, `${handler}(`);
    assert.match(body, /this\.load\(\)/, `${handler} loads the list again`);
  }
});

test('a range that goes backwards stops the request and empties the list', () => {
  const load = readMethod(panelSource, 'async load(');
  const rangeAt = load.indexOf('rangeError');
  const requestAt = load.indexOf('http.get');
  assert.notEqual(rangeAt, -1, 'the range is read');
  assert.notEqual(requestAt, -1, 'the events are asked for');
  assert.ok(rangeAt < requestAt, 'the range is checked before the request');
  assert.match(load, /this\.events\.set\(\[\]\)/);
  assert.match(load, /this\.nextBeforeId\.set\(null\)/);
  assert.match(
    panelSource,
    /rangeError = computed\(\(\) => platformDateRangeError\(this\.filters\(\)\)\)/,
  );
});

test('the panel drops the answers of a list that is no longer on the screen', () => {
  assert.match(panelSource, /createRequestGate\(\)/);
  const load = readMethod(panelSource, 'async load(');
  const more = readMethod(panelSource, 'async loadMore(');
  assert.match(load, /this\.requests\.start\(\)/);
  assert.match(more, /this\.requests\.current\(\)/);
  for (const body of [load, more]) {
    const drops = body.match(/if \(!this\.requests\.isCurrent\(ticket\)\) return;/g) || [];
    assert.equal(drops.length, 2, 'the answer and its failure are both checked');
  }
});

test('the panel asks for the list of its tab', () => {
  assert.match(panelSource, /userEventsUrl\(\s*this\.tab\(\),/);
});

test('each tab offers the types of event it can list', () => {
  assert.match(panelSource, /USER_ACTIVITY_TYPE_GROUPS/);
  assert.match(panelSource, /USER_CHANGES_TYPE_OPTIONS/);
  assert.match(panelSource, /USER_ACCESSES_TYPE_OPTIONS/);
});

test('the panel waits for the dialog to ask for its list', () => {
  assert.doesNotMatch(panelSource, /ngOnInit/);
});

test('the panel says what it has not found', () => {
  assert.match(panelSource, /USER_EVENTS_EMPTY_TEXT\[this\.tab\(\)\]/);
});

// ----- The dialog of the activity of a user -----

test('the dialog of the activity of a user is a dialog of the administration', () => {
  assert.match(dialogSource, /selector: 'app-user-activity-dialog'/);
  assert.match(dialogSource, /standalone: true/);
  assert.match(dialogSource, /changeDetection: ChangeDetectionStrategy\.OnPush/);
});

test('the dialog says who the activity is about', () => {
  assert.match(dialogSource, /\{\{\s*data\.user\.fullName\s*\|\|\s*data\.user\.username\s*\}\}/);
  assert.match(dialogSource, /@\{\{\s*data\.user\.username\s*\}\}/);
  assert.match(dialogSource, /\{\{\s*data\.user\.roleName\s*\}\}/);
});

test('the three lists come in order', () => {
  assert.deepEqual([...USER_AUDIT_TABS], ['activity', 'changes', 'accesses']);
  const activityAt = dialogSource.indexOf('Actividad');
  const changesAt = dialogSource.indexOf('Cambios');
  const accessesAt = dialogSource.indexOf('Accesos');
  assert.ok(activityAt !== -1, 'the activity has a name');
  assert.ok(changesAt !== -1, 'the changes have a name');
  assert.ok(accessesAt !== -1, 'the accesses have a name');
  assert.ok(activityAt < changesAt, 'the activity comes first');
  assert.ok(changesAt < accessesAt, 'the changes come before the accesses');
});

test('the dialog holds the three lists', () => {
  const panels = dialogSource.match(/<app-user-audit-events-panel/g) || [];
  assert.equal(panels.length, 3, 'each list has its own panel');
  assert.match(dialogSource, /tab="activity"/);
  assert.match(dialogSource, /tab="changes"/);
  assert.match(dialogSource, /tab="accesses"/);
});

test('the activity is asked for when the dialog opens', () => {
  assert.match(dialogSource, /this\.activityPanel\(\)\.load\(\)/);
});

test('the other two lists are asked for the first time they are opened', () => {
  assert.match(dialogSource, /loadedTabs/);
  assert.match(dialogSource, /this\.loadedTabs\.has\(tab\)/);
  assert.match(dialogSource, /this\.changesPanel\(\)\.load\(\)/);
  assert.match(dialogSource, /this\.accessesPanel\(\)\.load\(\)/);
});

test('the dialog hands the names of the courses and the modules to the lists', () => {
  assert.match(dialogSource, /\[valueLabels\]="data\.valueLabels"/);
});

// ----- Who may see the activity of a user -----

const auditPermission = {
  resource: 'audit-events',
  canRead: true,
  canCreate: false,
  canUpdate: false,
  canDelete: false,
};
const otherPermission = {
  resource: 'students',
  canRead: true,
  canCreate: false,
  canUpdate: false,
  canDelete: false,
};

test('the superadmin may see the activity without asking for its permissions', async () => {
  let asked = 0;
  const get = async () => {
    asked++;
    return [];
  };
  assert.equal(await loadOwnReadPermission(get, 'audit-events', true), true);
  assert.equal(asked, 0, 'the superadmin does not ask');
});

test('a role that may read the audit sees the activity of a user', async () => {
  const get = async () => [auditPermission];
  assert.equal(await loadOwnReadPermission(get, 'audit-events', false), true);
});

test('a role that may not read the audit does not see it', async () => {
  const get = async () => [{ ...auditPermission, canRead: false }];
  assert.equal(await loadOwnReadPermission(get, 'audit-events', false), false);
});

test('a role without the audit at all does not see it', async () => {
  const get = async () => [otherPermission];
  assert.equal(await loadOwnReadPermission(get, 'audit-events', false), false);
});

test('a failed request about the permissions leaves the activity hidden', async () => {
  const get = async () => {
    throw new Error('the backend is down');
  };
  assert.equal(await loadOwnReadPermission(get, 'audit-events', false), false);
});

// ----- The button that opens the activity -----

test('the administration asks whether the caller may read the audit', () => {
  assert.match(adminSource, /readonly canSeeUserActivity = signal\(false\)/);
  assert.match(adminSource, /loadOwnReadPermission\(/);
  assert.match(adminSource, /'audit-events'/);
});

test('the button of the activity is in the table and in the cards', () => {
  const buttons = adminSource.match(/title="Ver actividad"/g) || [];
  assert.equal(buttons.length, 2, 'the button is in the desktop table and in the mobile cards');
  const guards = adminSource.match(/@if \(canSeeUserActivity\(\)\)/g) || [];
  assert.equal(guards.length, 2, 'both buttons ask for the permission');
  assert.match(
    adminSource,
    /title="Ver actividad"\s*\[attr\.aria-label\]="'Ver actividad de ' \+ \(u\.fullName \|\| u\.username\)"\s*\(click\)="openActivityDialog\(u\)"/,
  );
});

test('the button of the activity is shown to every user, the superadmin too', () => {
  const guard = adminSource.indexOf("@if (u.roleName !== 'superadmin')");
  assert.ok(guard !== -1, 'the superadmin has no other actions');
  assert.ok(
    adminSource.indexOf('title="Ver actividad"') <
      adminSource.indexOf(
        "@if (u.roleName !== 'superadmin')",
        adminSource.indexOf('title="Ver actividad"'),
      ),
    'the button of the activity comes before the actions that the superadmin does not have',
  );
});

test('the dialog of the activity is opened with the user and the names of its courses', () => {
  const open = readMethod(adminSource, 'openActivityDialog(');
  assert.match(open, /UserActivityDialogComponent/);
  assert.match(open, /data:\s*\{\s*user,\s*valueLabels:/);
  assert.match(open, /courseValueLabels\(this\.courses\(\)\)/);
  assert.match(open, /moduleValueLabels\(MODULE_TREE\)/);
});

test('the dialog tells the three lists apart', () => {
  // Three references of the same type would all point at the first panel:
  // each one needs its own name.
  assert.match(
    dialogSource,
    /viewChild\.required<UserAuditEventsPanelComponent>\('activityPanel'\)/,
  );
  assert.match(
    dialogSource,
    /viewChild\.required<UserAuditEventsPanelComponent>\('changesPanel'\)/,
  );
  assert.match(
    dialogSource,
    /viewChild\.required<UserAuditEventsPanelComponent>\('accessesPanel'\)/,
  );
  assert.match(dialogSource, /#activityPanel/);
  assert.match(dialogSource, /#changesPanel/);
  assert.match(dialogSource, /#accessesPanel/);
});
