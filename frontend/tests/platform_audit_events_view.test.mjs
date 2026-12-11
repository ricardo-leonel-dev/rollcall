// The platform view of the audit trail: the events that belong to no
// institution, seen by the superadmin only.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/student_history_audit_events.test.mjs. The helpers are imported
// straight from their TypeScript source with Node's type stripping.
//
// What the user SEES on the screen is not asserted here — that needs a
// browser. What is asserted here is the decision behind it: the names of the
// access events, the details a login carries, the address of a page, the
// refusals, and the shape of the screen that asks for them.
//
//   node --test tests/platform_audit_events_view.test.mjs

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
const markUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/timeline-meta.util.ts')).href
);
const platformUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/platform-audit-event.util.ts')).href
);
const navItems = await import(pathToFileURL(resolve(FE_ROOT, 'src/app/core/nav-items.ts')).href);

const {
  ACCESS_EVENT_LABELS,
  AUDIT_EVENT_LABELS,
  auditAccessDetails,
  auditEventLabel,
  auditEventsUrl,
} = auditUtil;
const { auditEntityMeta, auditEventMeta } = markUtil;
const {
  PLATFORM_EVENTS_PAGE_SIZE,
  PLATFORM_EVENT_TYPE_OPTIONS,
  PLATFORM_TEXT_FILTER_MAX,
  SUPERADMIN_ONLY_ADMIN_TABS,
  adminTabRedirect,
  createRequestGate,
  nextPlatformTextFilter,
  normalizePlatformTextFilter,
  platformAuditEventsUrl,
  platformDateRangeError,
  platformEventsErrorMessage,
} = platformUtil;
const { SECTIONS, MODULE_TREE, MODULE_KEYS } = navItems;

const adminSource = readFileSync(
  resolve(FE_ROOT, 'src/app/features/admin/admin.component.ts'),
  'utf8',
);
const platformSource = readFileSync(
  resolve(FE_ROOT, 'src/app/features/admin/platform-audit-events.component.ts'),
  'utf8',
);
const studentSource = readFileSync(
  resolve(FE_ROOT, 'src/app/shared/components/audit-events-list/audit-events-list.component.ts'),
  'utf8',
);

// ----- Helpers -----

// An event of the trail, with the fields the access details read.
const accessEvent = (over = {}) => ({
  id: 1,
  eventType: 'LoginFailed',
  entityType: 'access',
  entityId: null,
  actorUserId: null,
  actorUsername: null,
  actorName: null,
  payload: {},
  occurredAt: '2026-12-08T10:00:00.000Z',
  ...over,
});

// The details of an event, read as the rows the screen shows them.
const rows = (event) =>
  auditAccessDetails(event).map((detail) => `${detail.label}: ${detail.value}`);

const noFilters = {
  eventType: null,
  dateFrom: null,
  dateTo: null,
  username: null,
  ip: null,
};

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

// The admin component's exported constant maps, read out of the source and
// evaluated as data.
function readStringMap(constName) {
  const marker = `export const ${constName}`;
  const markerAt = adminSource.indexOf(marker);
  assert.notEqual(markerAt, -1, `${constName} is exported by admin.component.ts`);
  const open = adminSource.indexOf('{', markerAt);
  let depth = 0;
  let close = -1;
  for (let i = open; i < adminSource.length; i++) {
    const ch = adminSource[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  assert.notEqual(close, -1, `${constName} is a closed object literal`);
  const literal = adminSource.slice(open, close + 1);
  const map = {};
  const entry = /(['"]?)([A-Za-z0-9_:.-]+)\1\s*:\s*'([^']*)'/g;
  let m;
  while ((m = entry.exec(literal)) !== null) map[m[2]] = m[3];
  return map;
}

const adminSection = SECTIONS.find((s) => s.key === 'admin');
assert.ok(adminSection, 'the admin section exists in the sidebar config');

// ----- The events of the platform are named -----

test('the access events are named in Spanish', () => {
  assert.deepEqual(ACCESS_EVENT_LABELS, {
    LoginSucceeded: 'Inicio de sesión exitoso',
    LoginFailed: 'Inicio de sesión fallido',
    LoginRateLimited: 'Inicio de sesión bloqueado',
  });
});

test('the labels of the access events are the ones the screen shows', () => {
  assert.equal(auditEventLabel('LoginSucceeded'), 'Inicio de sesión exitoso');
  assert.equal(auditEventLabel('LoginFailed'), 'Inicio de sesión fallido');
  assert.equal(auditEventLabel('LoginRateLimited'), 'Inicio de sesión bloqueado');
});

test('the names of the trail of a student are not touched', () => {
  const names = Object.keys(AUDIT_EVENT_LABELS);
  assert.equal(names.includes('LoginSucceeded'), false);
  assert.equal(names.includes('LoginFailed'), false);
  assert.equal(names.includes('LoginRateLimited'), false);
  assert.equal(names.includes('AbsenceRecorded'), true);
  assert.equal(names.length, 16);
});

// ----- What an access event says -----

const accessCases = [
  {
    name: 'a failed attempt says which user was tried and why',
    event: accessEvent({ payload: { username: 'jdoe', reason: 'unknown_user' } }),
    expected: ['Usuario: jdoe', 'Motivo: Usuario inexistente', 'IP: —', 'Navegador: —'],
  },
  {
    name: 'a disabled account says so',
    event: accessEvent({ payload: { username: 'jdoe', reason: 'inactive_user' } }),
    expected: ['Usuario: jdoe', 'Motivo: Usuario inactivo', 'IP: —', 'Navegador: —'],
  },
  {
    name: 'a wrong password says so',
    event: accessEvent({ payload: { username: 'jdoe', reason: 'wrong_password' } }),
    expected: ['Usuario: jdoe', 'Motivo: Contraseña incorrecta', 'IP: —', 'Navegador: —'],
  },
  {
    name: 'a reason nobody knows is shown as it came',
    event: accessEvent({ payload: { username: 'jdoe', reason: 'foo' } }),
    expected: ['Usuario: jdoe', 'Motivo: foo', 'IP: —', 'Navegador: —'],
  },
  {
    name: 'a successful login has no reason, and its user is the actor',
    event: accessEvent({ eventType: 'LoginSucceeded', actorUsername: 'root', actorUserId: 7 }),
    expected: ['Usuario: root', 'IP: —', 'Navegador: —'],
  },
  {
    name: 'a blocked attempt says how many were tried and in which window',
    event: accessEvent({
      eventType: 'LoginRateLimited',
      payload: { scope: 'ip_username', limit: 5, windowSeconds: 300, username: 'jdoe' },
    }),
    expected: [
      'Usuario: jdoe',
      'Motivo: Bloqueado: 5 intentos en 5 min (usuario e IP)',
      'IP: —',
      'Navegador: —',
    ],
  },
  {
    name: 'a block by address says so',
    event: accessEvent({
      eventType: 'LoginRateLimited',
      payload: { scope: 'ip', limit: 100, windowSeconds: 900, username: '' },
    }),
    expected: [
      'Usuario: —',
      'Motivo: Bloqueado: 100 intentos en 15 min (IP)',
      'IP: —',
      'Navegador: —',
    ],
  },
  {
    name: 'the address and the browser of the attempt are shown',
    event: accessEvent({
      payload: {
        username: 'jdoe',
        reason: 'unknown_user',
        ip: '10.0.0.1',
        userAgent: 'Mozilla/5.0 (X11)',
      },
    }),
    expected: [
      'Usuario: jdoe',
      'Motivo: Usuario inexistente',
      'IP: 10.0.0.1',
      'Navegador: Mozilla/5.0 (X11)',
    ],
  },
  {
    name: 'an event of the domain says nothing of the access',
    event: accessEvent({ eventType: 'AbsenceRecorded', entityType: 'absence', entityId: 4 }),
    expected: [],
  },
];

for (const { name, event, expected } of accessCases) {
  test(`the access details: ${name}`, () => {
    assert.deepEqual(rows(event), expected);
  });
}

test('an access event with no address and no browser shows a dash', () => {
  const details = rows(
    accessEvent({
      payload: { username: 'jdoe', reason: 'unknown_user', ip: null, userAgent: null },
    }),
  );
  assert.equal(details[2], 'IP: —');
  assert.equal(details[3], 'Navegador: —');
});

test('a window that is not a whole number of minutes is said in seconds', () => {
  const details = rows(
    accessEvent({
      eventType: 'LoginRateLimited',
      payload: { scope: 'ip', limit: 5, windowSeconds: 90 },
    }),
  );
  assert.equal(details[1], 'Motivo: Bloqueado: 5 intentos en 90 s (IP)');
});

// ----- The mark of an event -----

test('each access event has a mark of its own', () => {
  assert.equal(auditEventMeta({ eventType: 'LoginSucceeded', entityType: 'access' }).icon, 'login');
  assert.equal(auditEventMeta({ eventType: 'LoginFailed', entityType: 'access' }).icon, 'lock');
  assert.equal(
    auditEventMeta({ eventType: 'LoginRateLimited', entityType: 'access' }).icon,
    'block',
  );
});

test('the mark of an access event says what it was', () => {
  assert.match(
    auditEventMeta({ eventType: 'LoginSucceeded', entityType: 'access' }).classes,
    /emerald/,
  );
  assert.match(auditEventMeta({ eventType: 'LoginFailed', entityType: 'access' }).classes, /red/);
  assert.match(
    auditEventMeta({ eventType: 'LoginRateLimited', entityType: 'access' }).classes,
    /amber/,
  );
});

test('the mark of any other event is the one of the record it belongs to', () => {
  for (const entityType of [
    'absence',
    'citation',
    'enrollment',
    'justification',
    'student_withdrawal',
  ]) {
    assert.deepEqual(
      auditEventMeta({ eventType: 'AbsenceRecorded', entityType }),
      auditEntityMeta(entityType),
    );
  }
});

// ----- The address of a page -----

const urlCases = [
  {
    name: 'the first page asks for the events of the platform',
    filters: noFilters,
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50',
  },
  {
    name: 'the next page asks for the events before the cursor',
    filters: noFilters,
    beforeId: 900,
    expected: '/api/audit-events?scope=platform&limit=50&before_id=900',
  },
  {
    name: 'the type of event is asked for',
    filters: { ...noFilters, eventType: 'LoginFailed' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50&event_type=LoginFailed',
  },
  {
    name: 'the range of days is asked for',
    filters: { ...noFilters, dateFrom: '2026-12-01', dateTo: '2026-12-07' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50&date_from=2026-12-01&date_to=2026-12-07',
  },
  {
    name: 'the user is asked for',
    filters: { ...noFilters, username: 'jdoe' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50&username=jdoe',
  },
  {
    name: 'the address is asked for',
    filters: { ...noFilters, ip: '10.0.0.1' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50&ip=10.0.0.1',
  },
  {
    name: 'a user with spaces and symbols is escaped',
    filters: { ...noFilters, username: 'juan pérez%' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50&username=juan%20p%C3%A9rez%25',
  },
  {
    name: 'a blank user is not asked for',
    filters: { ...noFilters, username: '   ' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50',
  },
  {
    name: 'a blank address is not asked for',
    filters: { ...noFilters, ip: '' },
    beforeId: null,
    expected: '/api/audit-events?scope=platform&limit=50',
  },
  {
    name: 'every filter travels together, in order',
    filters: {
      eventType: 'LoginFailed',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-07',
      username: 'jdoe',
      ip: '10.0',
    },
    beforeId: 900,
    expected:
      '/api/audit-events?scope=platform&limit=50&event_type=LoginFailed&date_from=2026-12-01&date_to=2026-12-07&username=jdoe&ip=10.0&before_id=900',
  },
];

for (const { name, filters, beforeId, expected } of urlCases) {
  test(`the address of a page: ${name}`, () => {
    assert.equal(platformAuditEventsUrl(filters, beforeId, PLATFORM_EVENTS_PAGE_SIZE), expected);
  });
}

test('the platform view never asks for the events of an enrollment', () => {
  const url = platformAuditEventsUrl(
    { ...noFilters, username: 'jdoe' },
    null,
    PLATFORM_EVENTS_PAGE_SIZE,
  );
  assert.doesNotMatch(url, /enrollment_id/);
});

test('the platform view always asks for the platform', () => {
  const url = platformAuditEventsUrl(noFilters, null, PLATFORM_EVENTS_PAGE_SIZE);
  assert.match(url, /scope=platform/);
});

test('the page of the platform holds fifty events, like the trail of a student', () => {
  assert.equal(PLATFORM_EVENTS_PAGE_SIZE, 50);
});

// ----- The filters of text -----

const textCases = [
  { name: 'a name is trimmed', raw: '  jdoe  ', expected: 'jdoe' },
  { name: 'a blank name is no name', raw: '   ', expected: null },
  { name: 'an empty name is no name', raw: '', expected: null },
  { name: 'a name that is too long is cut', raw: 'a'.repeat(300), expected: 'a'.repeat(255) },
  { name: 'nothing is no name', raw: null, expected: null },
  { name: 'undefined is no name', raw: undefined, expected: null },
];

for (const { name, raw, expected } of textCases) {
  test(`the filter of text: ${name}`, () => {
    assert.equal(normalizePlatformTextFilter(raw), expected);
  });
}

test('the filter of text is never longer than the backend accepts', () => {
  assert.equal(PLATFORM_TEXT_FILTER_MAX, 255);
  assert.equal(normalizePlatformTextFilter('b'.repeat(300)).length, 255);
});

test('the address of a page never carries a name that is too long', () => {
  const url = platformAuditEventsUrl(
    { ...noFilters, username: 'c'.repeat(300) },
    null,
    PLATFORM_EVENTS_PAGE_SIZE,
  );
  assert.doesNotMatch(url, /c{256}/);
});

// ----- The range of days -----

test('a range that goes backwards is refused', () => {
  const message = platformDateRangeError({
    ...noFilters,
    dateFrom: '2026-12-08',
    dateTo: '2026-12-01',
  });
  assert.equal(message, 'La fecha "Desde" no puede ser posterior a "Hasta".');
});

test('a range of one day is valid', () => {
  assert.equal(
    platformDateRangeError({ ...noFilters, dateFrom: '2026-12-01', dateTo: '2026-12-01' }),
    null,
  );
});

test('a range with one end is valid', () => {
  assert.equal(platformDateRangeError({ ...noFilters, dateFrom: '2026-12-01' }), null);
  assert.equal(platformDateRangeError({ ...noFilters, dateTo: '2026-12-01' }), null);
});

test('a range that goes forward is valid', () => {
  assert.equal(
    platformDateRangeError({ ...noFilters, dateFrom: '2026-12-01', dateTo: '2026-12-07' }),
    null,
  );
});

// ----- The refusals -----

const errorCases = [
  {
    status: 403,
    message: 'Solo un superadmin puede ver los eventos de plataforma.',
    canRetry: false,
  },
  {
    status: 400,
    message: 'Los filtros no son válidos. Revisa las fechas y el tipo de evento.',
    canRetry: false,
  },
  {
    status: 500,
    message: 'No se pudieron cargar los eventos de plataforma.',
    canRetry: true,
  },
  {
    status: 0,
    message: 'No se pudieron cargar los eventos de plataforma.',
    canRetry: true,
  },
];

for (const { status, message, canRetry } of errorCases) {
  test(`the refusal of a ${status}: ${message}`, () => {
    assert.deepEqual(platformEventsErrorMessage(status), { message, canRetry });
  });
}

// ----- The types of event that can be asked for -----

test('the types of event are the ones that can happen without an institution', () => {
  assert.deepEqual(PLATFORM_EVENT_TYPE_OPTIONS, [
    { value: null, label: 'Todos' },
    { value: 'LoginSucceeded', label: 'Inicio de sesión exitoso' },
    { value: 'LoginFailed', label: 'Inicio de sesión fallido' },
    { value: 'LoginRateLimited', label: 'Inicio de sesión bloqueado' },
  ]);
});

// ----- The screen that asks for them -----

test('the platform view is a screen of the administration', () => {
  assert.match(platformSource, /selector: 'app-platform-audit-events'/);
  assert.match(platformSource, /standalone: true/);
  assert.match(platformSource, /changeDetection: ChangeDetectionStrategy\.OnPush/);
});

test('the platform view shows the list of the trail of the feature 57', () => {
  assert.match(platformSource, /<app-audit-events-list/);
  assert.match(platformSource, /\[events\]="events\(\)"/);
  assert.match(platformSource, /\[hasMore\]="nextBeforeId\(\) !== null"/);
  assert.match(platformSource, /\(loadMore\)="loadMore\(\)"/);
  assert.match(platformSource, /\(retry\)="retry\(\)"/);
});

test('the platform view asks the backend with the filters it holds', () => {
  assert.match(platformSource, /platformAuditEventsUrl\(/);
  assert.match(platformSource, /this\.http\.get<AuditEventPage>\(/);
});

test('a range that goes backwards stops the request', () => {
  const load = readMethod(platformSource, 'async load(');
  const rangeAt = load.indexOf('rangeError');
  const requestAt = load.indexOf('http.get');
  assert.notEqual(rangeAt, -1, 'load reads the range error');
  assert.notEqual(requestAt, -1, 'load asks for the events');
  assert.ok(rangeAt < requestAt, 'the range is checked before the request');
});

test('an answer of a load is dropped once a newer load started', () => {
  const gate = createRequestGate();
  const first = gate.start();
  assert.equal(gate.isCurrent(first), true);
  const second = gate.start();
  assert.equal(gate.isCurrent(first), false, 'the older answer is dropped');
  assert.equal(gate.isCurrent(second), true);
});

test('a page asked for before a newer load is dropped, its failure too', () => {
  const gate = createRequestGate();
  gate.start();
  const more = gate.current();
  gate.start();
  // The same check decides the page, the failure and the end of the spinner.
  assert.equal(gate.isCurrent(more), false);
});

test('a page asked for after the last load is used', () => {
  const gate = createRequestGate();
  const load = gate.start();
  const more = gate.current();
  assert.equal(more, load, 'the page continues the list of that load');
  assert.equal(gate.isCurrent(more), true);
  const next = gate.current();
  assert.equal(gate.isCurrent(more), true, 'a second page does not make the first stale');
  assert.equal(gate.isCurrent(next), true);
});

test('a load refused by its range still makes the answers on their way stale', () => {
  const gate = createRequestGate();
  const load = gate.start();
  const more = gate.current();
  gate.start(); // the refused range: no request, but a new ticket
  assert.equal(gate.isCurrent(load), false);
  assert.equal(gate.isCurrent(more), false);
});

test('the platform view drops the stale answers of load and loadMore', () => {
  const load = readMethod(platformSource, 'async load(');
  const startAt = load.indexOf('this.requests.start()');
  assert.notEqual(startAt, -1, 'load takes a new ticket');
  assert.ok(startAt < load.indexOf('rangeError'), 'the ticket is taken before the range is read');
  assert.match(load, /this\.loadingMore\.set\(false\);/);
  const more = readMethod(platformSource, 'async loadMore(');
  assert.match(more, /this\.requests\.current\(\)/);
  for (const body of [load, more]) {
    const drops = body.match(/if \(!this\.requests\.isCurrent\(ticket\)\) return;/g) || [];
    assert.equal(drops.length, 2, 'both the answer and its failure are checked');
  }
});

test('a filter that changes starts the list again', () => {
  for (const handler of [
    'onEventTypeChange',
    'onDateFromChange',
    'onDateToChange',
    'applyUsername',
    'applyIp',
  ]) {
    const body = readMethod(platformSource, `${handler}(`);
    assert.match(body, /this\.load\(\)/, `${handler} loads the list again`);
  }
});

test('the name and the address are applied with the value that was typed', () => {
  const username = readMethod(platformSource, 'applyUsername(');
  const ip = readMethod(platformSource, 'applyIp(');

  assert.match(username, /nextPlatformTextFilter\(this\.username\(\), value\)/);
  assert.match(ip, /nextPlatformTextFilter\(this\.ip\(\), value\)/);
});

test('a text filter applied again with the same value asks for nothing', () => {
  assert.deepEqual(nextPlatformTextFilter('ana', '  ana '), { value: 'ana', changed: false });
  assert.deepEqual(nextPlatformTextFilter(null, '   '), { value: null, changed: false });
  assert.deepEqual(nextPlatformTextFilter('ana', 'ana2'), { value: 'ana2', changed: true });
  assert.deepEqual(nextPlatformTextFilter('ana', ''), { value: null, changed: true });
  for (const handler of ['applyUsername', 'applyIp']) {
    assert.match(readMethod(platformSource, `${handler}(`), /if \(!next\.changed\) return;/);
  }
});

test('the name and the address are applied on blur too', () => {
  assert.match(platformSource, /\(blur\)="applyUsername\(usernameDraft\(\)\)"/);
  assert.match(platformSource, /\(blur\)="applyIp\(ipDraft\(\)\)"/);
});

test('the name and the address can be cleared with a button', () => {
  assert.match(platformSource, /\(click\)="clearUsername\(\)"/);
  assert.match(platformSource, /\(click\)="clearIp\(\)"/);
  const username = readMethod(platformSource, 'clearUsername(');
  assert.match(username, /this\.usernameDraft\.set\(''\)/);
  assert.match(username, /this\.applyUsername\(''\)/);
  const ip = readMethod(platformSource, 'clearIp(');
  assert.match(ip, /this\.ipDraft\.set\(''\)/);
  assert.match(ip, /this\.applyIp\(''\)/);
});

test('the name and the address are applied when Enter is pressed', () => {
  assert.match(platformSource, /maxlength="255"/);
  assert.match(platformSource, /\(keydown\.enter\)="applyUsername\(/);
  assert.match(platformSource, /\(keydown\.enter\)="applyIp\(/);
});

test('typing a name does not ask for anything', () => {
  assert.doesNotMatch(platformSource, /\(input\)/);
  assert.doesNotMatch(platformSource, /valueChanges/);
});

test('the platform view says when there is nothing to show', () => {
  const copies = platformSource.match(/No hay eventos de plataforma para estos filtros\./g) || [];
  assert.equal(copies.length, 1, 'the copy of the empty list is written once');
  assert.match(platformSource, /\[emptyText\]="emptyText"/);
});

test('the platform view refuses to ask again when the backend refused', () => {
  assert.match(platformSource, /platformEventsErrorMessage\(/);
  assert.match(platformSource, /\[canRetry\]="canRetry\(\)"/);
});

// ----- The list of the trail of the feature 57 keeps its behavior -----

test('the trail of a student keeps its own empty text', () => {
  assert.match(
    studentSource,
    /emptyText = input\('Sin eventos de auditoría para esta matrícula'\)/,
  );
  assert.match(studentSource, /\{\{\s*emptyText\(\)\s*\}\}/);
});

test('the trail of a student keeps the retry by default', () => {
  assert.match(studentSource, /canRetry = input\(true\)/);
});

test('the trail of a student hides the actor of an event that has none', () => {
  assert.match(studentSource, /showActor/);
  assert.match(studentSource, /@if \(row\.showActor\)/);
});

test('the trail of a student shows the details of an access event', () => {
  assert.match(studentSource, /auditAccessDetails\(/);
  assert.match(studentSource, /class="audit-access"/);
});

test('the trail of a student draws the mark of the event, not only of its record', () => {
  assert.match(studentSource, /auditEventMeta\(/);
});

test('the trail of a student asks for the events of its enrollment, without a scope', () => {
  const url = auditEventsUrl(42, null, 50);
  assert.match(url, /enrollment_id=42/);
  assert.doesNotMatch(url, /scope/);
});

// ----- The screen is only for the superadmin -----

test('the sidebar offers the platform events to the superadmin only', () => {
  const entry = adminSection.subnav.find((e) => e.queryParams?.tab === 'platform-events');
  assert.ok(entry, 'the platform events entry exists in the admin subnav');
  assert.equal(entry.route, '/admin');
  assert.equal(entry.label, 'Eventos de plataforma');
  assert.equal(entry.moduleKey, 'admin');
  assert.equal(entry.superAdminOnly, true);
  assert.deepEqual(entry.queryParams, { tab: 'platform-events' });
});

test('the platform events come right after the institutions', () => {
  const labels = adminSection.subnav.map((entry) => entry.label);
  assert.equal(labels[labels.indexOf('Instituciones') + 1], 'Eventos de plataforma');
});

test('the institutions stay for the superadmin only', () => {
  const entry = adminSection.subnav.find((e) => e.queryParams?.tab === 'institutions');
  assert.equal(entry.superAdminOnly, true);
});

test('no permission can open the platform view', () => {
  const adminTree = MODULE_TREE.find((node) => node.key === 'admin');
  const childKeys = (adminTree?.children || []).map((child) => child.key);
  assert.equal(childKeys.includes('platform-events'), false);
  assert.equal(childKeys.includes('admin:platform-events'), false);
  assert.equal(
    MODULE_KEYS.some((key) => key.key.includes('platform-events')),
    false,
  );
});

test('the platform view is rendered only for the superadmin', () => {
  assert.match(
    adminSource,
    /@if \(activeTab\(\) === 'platform-events' && auth\.isSuperAdmin\(\)\)/,
  );
  const renders = adminSource.match(/<app-platform-audit-events/g) || [];
  assert.equal(renders.length, 1, 'the platform view is rendered once');
});

test('the platform view is a chapter of the administration', () => {
  assert.equal(readStringMap('ADMIN_TAB_CHAPTER_NUMERAL')['platform-events'], 'IX');
  assert.equal(
    readStringMap('ADMIN_TAB_EYEBROW_SUFFIX')['platform-events'],
    'Eventos de plataforma',
  );
  assert.equal(readStringMap('ADMIN_TAB_TITLE')['platform-events'], 'Eventos de plataforma');
});

test('the institutions keep their chapter', () => {
  assert.equal(readStringMap('ADMIN_TAB_CHAPTER_NUMERAL')['institutions'], 'VIII');
});

test('anyone but the superadmin is sent from a reserved tab to the users', () => {
  assert.deepEqual([...SUPERADMIN_ONLY_ADMIN_TABS], ['institutions', 'platform-events']);
  assert.equal(adminTabRedirect('platform-events', false), 'users');
  assert.equal(adminTabRedirect('institutions', false), 'users');
  assert.equal(adminTabRedirect('platform-events', true), null);
  assert.equal(adminTabRedirect('institutions', true), null);
  assert.equal(adminTabRedirect('courses', false), null);
  assert.equal(adminTabRedirect(null, false), 'users');
  assert.equal(adminTabRedirect(null, true), 'users');
  assert.match(
    adminSource,
    /adminTabRedirect\(\s*this\.route\.snapshot\.queryParamMap\.get\('tab'\),\s*this\.auth\.isSuperAdmin\(\),?\s*\)/,
  );
  assert.match(adminSource, /queryParams: \{ tab: redirect \}, replaceUrl: true/);
});
