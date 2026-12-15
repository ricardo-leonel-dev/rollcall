#!/usr/bin/env bash
# Wrapper script that compiles tests to /tmp and runs them with node --test,
# using NODE_PATH to find node_modules in the project root.
set -e
cd "$(dirname "$0")/.."
rm -rf /tmp/test-build
./node_modules/.bin/tsc \
  --module commonjs \
  --target ES2022 \
  --experimentalDecorators \
  --emitDecoratorMetadata \
  --esModuleInterop \
  --strict \
  --skipLibCheck \
  --rootDir . \
  --outDir /tmp/test-build \
  src/app.ts \
  tests/notification-templates.test.ts \
  tests/message-template-catalog.test.ts \
  tests/user-modules.test.ts \
  tests/withdrawal-reasons.test.ts \
  tests/request-validation.test.ts \
  tests/reason-body-validation.test.ts \
  tests/reason-usage-counts.test.ts \
  tests/student-withdrawals.test.ts \
  tests/withdrawn-enrollment-hiding.test.ts \
  tests/withdrawn-students-support.test.ts \
  tests/domain-events.test.ts \
  tests/domain-events-actor-snapshot.test.ts \
  tests/justification-update.test.ts \
  tests/justification-updated-event.test.ts \
  tests/justification-cascade-events.test.ts \
  tests/absence-update.test.ts \
  tests/attendance-request-validation.test.ts \
  tests/academic-catalog-request-validation.test.ts \
  tests/dashboard-summary-split.test.ts \
  tests/enrollment-updated-event.test.ts \
  tests/enrollment-lifecycle-events.test.ts \
  tests/citation-domain-events.test.ts \
  tests/user-domain-events.test.ts \
  tests/mutation-checks-under-lock.test.ts \
  tests/delete-only-empty-enrollments.test.ts \
  tests/academic-year-course-delete.test.ts \
  tests/drop-enrollment-is-enrolled.test.ts \
  tests/course-section.test.ts \
  tests/student-history-timeline.test.ts \
  tests/students-name-collation.test.ts \
  tests/alphabetical-roster-numbering.test.ts \
  tests/history-roster-number-period-cohort.test.ts \
  tests/drop-roster-number.test.ts \
  tests/roster-import-transaction.test.ts \
  tests/roster-workbook-reader.test.ts \
  tests/roster-import-size-limit.test.ts \
  tests/upload-limit-errors.test.ts \
  tests/roles-write-superadmin-only.test.ts \
  tests/permissions-me.test.ts \
  tests/jwt-secret-required.test.ts \
  tests/access-events.test.ts \
  tests/export-modes.test.ts \
  tests/login-rate-limit.test.ts \
  tests/login-rate-limit-redis.test.ts \
  tests/audit-events-text-filters.test.ts \
  tests/request-logging.test.ts \
  tests/log-redaction.test.ts \
  tests/helpers/memory-login-store.ts \
  tests/helpers/roster-workbook.ts \
  tests/helpers/test-app.ts \
  tests/helpers/test-users.ts \
  tests/helpers/test-templates.ts \
  tests/helpers/test-template-actions.ts
NODE_PATH="$(pwd)/node_modules" exec node --test --test-concurrency=1 \
  /tmp/test-build/tests/notification-templates.test.js \
  /tmp/test-build/tests/message-template-catalog.test.js \
  /tmp/test-build/tests/user-modules.test.js \
  /tmp/test-build/tests/withdrawal-reasons.test.js \
  /tmp/test-build/tests/request-validation.test.js \
  /tmp/test-build/tests/reason-body-validation.test.js \
  /tmp/test-build/tests/reason-usage-counts.test.js \
  /tmp/test-build/tests/student-withdrawals.test.js \
  /tmp/test-build/tests/withdrawn-enrollment-hiding.test.js \
  /tmp/test-build/tests/withdrawn-students-support.test.js \
  /tmp/test-build/tests/domain-events.test.js \
  /tmp/test-build/tests/domain-events-actor-snapshot.test.js \
  /tmp/test-build/tests/justification-update.test.js \
  /tmp/test-build/tests/justification-updated-event.test.js \
  /tmp/test-build/tests/justification-cascade-events.test.js \
  /tmp/test-build/tests/absence-update.test.js \
  /tmp/test-build/tests/attendance-request-validation.test.js \
  /tmp/test-build/tests/academic-catalog-request-validation.test.js \
  /tmp/test-build/tests/dashboard-summary-split.test.js \
  /tmp/test-build/tests/enrollment-updated-event.test.js \
  /tmp/test-build/tests/enrollment-lifecycle-events.test.js \
  /tmp/test-build/tests/citation-domain-events.test.js \
  /tmp/test-build/tests/user-domain-events.test.js \
  /tmp/test-build/tests/mutation-checks-under-lock.test.js \
  /tmp/test-build/tests/delete-only-empty-enrollments.test.js \
  /tmp/test-build/tests/academic-year-course-delete.test.js \
  /tmp/test-build/tests/drop-enrollment-is-enrolled.test.js \
  /tmp/test-build/tests/course-section.test.js \
  /tmp/test-build/tests/student-history-timeline.test.js \
  /tmp/test-build/tests/students-name-collation.test.js \
  /tmp/test-build/tests/alphabetical-roster-numbering.test.js \
  /tmp/test-build/tests/history-roster-number-period-cohort.test.js \
  /tmp/test-build/tests/drop-roster-number.test.js \
  /tmp/test-build/tests/roster-import-transaction.test.js \
  /tmp/test-build/tests/roster-workbook-reader.test.js \
  /tmp/test-build/tests/roster-import-size-limit.test.js \
  /tmp/test-build/tests/upload-limit-errors.test.js \
  /tmp/test-build/tests/roles-write-superadmin-only.test.js \
  /tmp/test-build/tests/permissions-me.test.js \
  /tmp/test-build/tests/jwt-secret-required.test.js \
  /tmp/test-build/tests/access-events.test.js \
  /tmp/test-build/tests/export-modes.test.js \
  /tmp/test-build/tests/login-rate-limit.test.js \
  /tmp/test-build/tests/login-rate-limit-redis.test.js \
  /tmp/test-build/tests/audit-events-text-filters.test.js \
  /tmp/test-build/tests/request-logging.test.js \
  /tmp/test-build/tests/log-redaction.test.js
