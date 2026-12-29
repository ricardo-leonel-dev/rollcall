# Requirements — Reemplazar xlsx 0.18.5 por exceljs en la importación

Alcance: solo backend (`attendance_backend`). La lectura del libro en `importRoster`
(`src/services/import.service.ts`), expuesta como `POST /api/import/roster`
(`src/controllers/import.controller.ts`). Nada del recorrido de filas, transacciones por hoja,
savepoints por fila, contadores ni eventos de auditoría cambia: solo la forma de convertir el
buffer subido en una lista de hojas con su matriz de celdas.

## Request (verbatim)
Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Descripción registrada de la feature (el pedido verbatim es el del lote de features, no habla de
esta en particular):

> xlsx 0.18.5 de npm no recibe parches y tiene CVE-2023-30533 (prototype pollution) y
> CVE-2024-22363 (ReDoS), ambos al leer archivos subidos. Reemplazarlo por exceljs en
> src/services/import.service.ts con el mismo comportamiento de importación.
>
> Acceptance: xlsx eliminado de package.json; la importación de nómina produce el mismo resultado
> que antes con los archivos de prueba existentes; casos borde cubiertos: hojas vacías, celdas
> combinadas, fechas, archivo inválido.

## Assumptions
- S1: "archivos de prueba existentes" son los libros que arma `buildWorkbook` en
  `tests/roster-import-transaction.test.ts`; el repo no tiene archivos `.xlsx` versionados. La
  evidencia de "mismo resultado que antes" es una prueba de referencia escrita y en verde **con
  xlsx todavía instalado**, que después sigue en verde con exceljs (la descripción dice "produce el
  mismo resultado que antes").
- S2: los archivos `.xls` (BIFF) y `.csv` dejan de aceptarse: exceljs no lee `.xls`, y hoy xlsx
  los acepta en silencio. Se rechazan con 400 y un mensaje que pide guardar como `.xlsx`. El
  `accept=".xlsx,.xls"` y el texto "Formatos: .xlsx, .xls" del frontend
  (`frontend/src/app/features/admin/admin.component.ts`) quedan fuera de esta feature; hace falta
  una card en el frontend para quitar `.xls` (la descripción dice "con el mismo comportamiento de
  importación", pero exceljs no permite mantenerlo para `.xls`).
- S3: hoy un archivo inválido **no** da 4xx: un archivo que no es zip se lee como texto/CSV y
  devuelve 200 con todo en cero (y registra `RosterImported`), y un zip corrupto lanza un error sin
  `status` (500). Se cambia a 400 con mensaje propio y sin escribir nada (la descripción pide cubrir
  "archivo inválido" como caso borde).
- S4: en celdas combinadas solo la celda superior izquierda trae el valor; el resto del rango se
  lee como vacía, igual que hoy (exceljs por defecto repite el valor en todo el rango).
- S5: una celda con fecha se lee como el mismo día calendario que muestra Excel, sin depender de la
  zona horaria del proceso. Hoy xlsx arma la fecha en hora local; con UTC o zonas negativas (Ecuador,
  -05) el día resultante es el mismo, así que en la práctica no cambia nada.
- S6: la matriz de cada hoja empieza en la celda superior izquierda del rango usado de la hoja, como
  hoy; por eso los encabezados se siguen buscando en `rows[5]` y los errores siguen diciendo
  `fila ${r + 1}` con la misma numeración.
- S7: el error de celda (`#N/A`, `#DIV/0!`, etc.) se lee como vacío, como hoy.

## R1 — Matriz de la hoja con la misma forma que hoy
WHEN se importa un libro `.xlsx` válido, the system SHALL entregar al recorrido de filas, por cada
hoja en el orden de pestañas del libro, el nombre de la hoja y una matriz de filas con la misma forma
que produce hoy `sheet_to_json(ws, { header: 1, defval: '' })`.

| Caso | Hoja de entrada | Esperado |
|---|---|---|
| a | libro con hojas `B`, `A`, `C` en ese orden de pestañas | se recorren `B`, `A`, `C` |
| b | celda sin valor dentro del rango usado | `''` en esa posición |
| c | fila completamente vacía entre filas con datos | la fila está en la matriz, con `''` en cada columna |
| d | filas con distinto largo | todas las filas tienen el ancho del rango usado, completadas con `''` |
| e | primera celda con valor en `C3`, otra en `D5` | `[['hi',''],['',''],['',5]]` (la matriz empieza en `C3`) |
| f | hoja sin ninguna celda (hoja vacía) | matriz `[]`; la hoja se salta, no crea curso ni cuenta en `coursesProcessed` |
| g | hoja oculta | se recorre igual que una visible |

## R2 — Valores de celda planos
WHEN una celda del rango usado tiene valor, the system SHALL ponerlo en la matriz como valor plano
(`string`, `number`, `boolean`, `Date` o `''`), nunca como objeto de la librería.

| Caso | Celda | Valor en la matriz |
|---|---|---|
| a | texto `"PEREZ ANA"` | `'PEREZ ANA'` |
| b | número `991606679` | `991606679` (number) |
| c | booleano `TRUE` | `true` |
| d | fecha `2010-05-03` con formato de fecha | `Date` cuyo `toISOString().slice(0,10)` es `'2010-05-03'` |
| e | fórmula `=1+1` con resultado guardado `2` | `2` |
| f | fórmula sin resultado guardado | `''` |
| g | texto enriquecido `"PEREZ "` + `"ANA"` (negrita) | `'PEREZ ANA'` |
| h | hipervínculo con texto visible `"correo@x.com"` | `'correo@x.com'` |
| i | error `#N/A` | `''` |
| j | fecha de nacimiento `2010-05-03` importada con `importRoster` | `students.birth_date = '2010-05-03'` |

## R3 — Celdas combinadas
WHEN una hoja tiene un rango de celdas combinadas, the system SHALL dejar el valor solo en la celda
superior izquierda del rango y `''` en las demás celdas del rango.

| Caso | Rango combinado | Esperado |
|---|---|---|
| a | `A5:B5` con `'a'` | `rows[4][0] = 'a'`, `rows[4][1] = ''` |
| b | `B7:B8` (vertical) con `'PEREZ ANA'` en la columna del nombre | se importa un solo estudiante `PEREZ ANA` (la fila 8 se salta por nombre vacío) |

## R4 — Archivo inválido
IF el archivo subido no es un libro `.xlsx` legible THEN the system SHALL responder 400 con un
mensaje en `error`, sin escribir estudiantes, matrículas, cursos ni eventos (`RosterImported`
incluido).

| Caso | Archivo | Esperado |
|---|---|---|
| a | texto plano `"hello world"` | 400, `error = 'Archivo inválido: se espera un libro de Excel .xlsx'` |
| b | 500 bytes aleatorios | 400, mismo mensaje que (a) |
| c | archivo vacío (0 bytes) | 400, mismo mensaje que (a) |
| d | `.csv` (`"a,b\n1,2"`) | 400, mismo mensaje que (a) |
| e | firma zip (`PK\x03\x04`) con contenido corrupto | 400, mismo mensaje que (a) |
| f | zip válido que no es un libro (sin `xl/workbook.xml`) | 400, mismo mensaje que (a) |
| g | `.xls` (firma OLE `D0 CF 11 E0`) | 400, `error = 'El formato .xls no es compatible: guarda el archivo como .xlsx e intenta de nuevo'` |
| h | cualquier caso anterior | no hay filas nuevas en `students`, `enrollments`, `courses` ni `domain_events` de la institución |

## R5 — Sin la dependencia xlsx
The system SHALL no depender del paquete `xlsx`: ni `package.json` (dependencies y devDependencies)
ni `pnpm-lock.yaml` lo listan, ningún archivo de `src/` ni `tests/` lo importa, y `exceljs` figura
en `dependencies`.

## P1 — La importación de nómina da el mismo resultado
Un libro de referencia con todas las columnas que lee el import (cédula y teléfonos numéricos sin
cero inicial, sexo, fecha de nacimiento como fecha y como texto `dd/mm/yyyy`, representante con
teléfono y correo, correo del estudiante, una fila sin nombre, dos hojas) produce, con exceljs, el
mismo reporte y las mismas filas en `students`, `guardians`, `enrollments` y `courses` que produce
hoy con xlsx (prueba escrita y en verde antes del cambio de librería).

## P2 — Pruebas existentes de la importación
Todas las pruebas de `tests/roster-import-transaction.test.ts` siguen en verde con su helper
`buildWorkbook` reescrito sobre exceljs y sin cambiar ninguna aserción.
