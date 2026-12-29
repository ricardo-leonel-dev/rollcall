# Tasks — Reemplazar xlsx 0.18.5 por exceljs en la importación

En orden. Cada tarea nombra los archivos que toca y los `R<n>`/`P<n>` que cubre. Para correr una
sola prueba, compilar con `tests/run.sh` y ejecutar el `.js` correspondiente; la suite completa
siempre con `timeout 580 tests/run.sh`.

- [x] T1 (R5) `pnpm add exceljs` en `backend/` (sin quitar xlsx todavía). Hecho: `exceljs` en
      `dependencies` de `package.json` y en `pnpm-lock.yaml`; `pnpm build` en verde.
- [x] T2 (P1) En `tests/roster-import-transaction.test.ts`, agregar la prueba de referencia del
      import (libro de P1 armado con exceljs, dos hojas) con expectativas literales del reporte y
      de las filas de `students`, `guardians`, `enrollments` y `courses`, tomadas de la corrida con
      xlsx. Hecho: en verde con xlsx.
- [x] T3 (R1, R2, R3) Extraer `readWorkbookRows` en `src/services/import.service.ts`, todavía
      implementada con `XLSX.read` + `sheet_to_json` (refactor puro), y hacer que `importRoster` la
      use. Crear `tests/roster-workbook-reader.test.ts` con los casos R1.a–g, R2.a–i y R3.a (tabla,
      una prueba por requisito) y agregarlo a las dos listas de `tests/run.sh`. Hecho: todo en
      verde con xlsx, incluidas las pruebas de T2 y las existentes.
- [x] T4 (R1, R2, R3) Reimplementar `readWorkbookRows` con exceljs según `design.md` (`dimensions`,
      `cellValue` con la comprobación de `master`, `plainValue`). Hecho: las pruebas de T2 y T3
      siguen en verde sin tocar sus expectativas.
- [x] T5 (R2, R3) En `tests/roster-import-transaction.test.ts`, agregar los casos de
      `importRoster`: R2.j (fecha de nacimiento como fecha → `birth_date = '2010-05-03'`) y R3.b
      (nombre combinado `B7:B8` → un solo estudiante, `studentsCreated = 1`, `studentsUpdated = 0`).
- [x] T6 (R4) Escribir los casos R4.a–g en `tests/roster-workbook-reader.test.ts` (`assert.rejects`
      con `status` 400 y el mensaje exacto) y R4.h en `tests/roster-import-transaction.test.ts` vía
      `POST /api/import/roster` (400 y sin filas nuevas en `students`, `enrollments`, `courses` ni
      `domain_events` de la institución); después, la comprobación de firma, el `try` sobre `load`
      y el control de cero hojas en `readWorkbookRows`.
- [x] T7 (P2, R5) Reescribir `buildWorkbook` de `tests/roster-import-transaction.test.ts` sobre
      exceljs (ahora `async`, ajustando sus llamadas con `await`) sin cambiar ninguna aserción;
      quitar `import * as XLSX` de ese archivo y del service; `pnpm remove xlsx`; agregar en
      `tests/roster-workbook-reader.test.ts` una prueba que lee `package.json` y `pnpm-lock.yaml` y
      comprueba que no listan `xlsx` y que `exceljs` está en `dependencies`. Hecho:
      `grep -rn "from 'xlsx'" src tests` vacío, `xlsx` ausente de `package.json` y de
      `pnpm-lock.yaml`, `pnpm build` en verde.
- [x] T8 (R1–R5, P1, P2) `timeout 580 tests/run.sh` completo en verde; anotar en
      `progress/replace_xlsx_dependency/impl.md` la trazabilidad y que el frontend sigue
      ofreciendo `.xls` (card aparte, S2).
