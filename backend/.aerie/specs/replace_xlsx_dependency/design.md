# Design — Reemplazar xlsx 0.18.5 por exceljs en la importación

Convenciones del proyecto: `docs/architecture.md` (controller/service 1:1, errores con `status`
que `errorMiddleware` traduce) y `docs/conventions.md` (helpers de pruebas en `tests/helpers/`,
pruebas con `node --test` vía `tests/run.sh`). Aquí solo se explican las decisiones dentro de ese
marco.

## Comportamiento actual medido (xlsx 0.18.5)

Probado con el `node_modules/xlsx` instalado antes de redactar:

| Entrada | Hoy |
|---|---|
| texto / bytes aleatorios / buffer vacío / `.csv` | se lee como CSV: una hoja `Sheet1` con < 7 filas, se salta, respuesta 200 con todo en 0 y evento `RosterImported` |
| zip corrupto | lanza `Unsupported ZIP file` sin `status` → 500 |
| `.xls` (BIFF8) | se lee igual que `.xlsx` |
| hoja con celdas en `C3` y `D5` | `[['hi',''],['',''],['',5]]` (relativa al rango usado) |
| fila vacía dentro del rango | se conserva con `''` |
| celda con error | `''` |
| fecha `2010-05-03` | `Date` a medianoche **local** (UTC → `...T00:00Z`, -05 → `...T05:00Z`) |
| fórmula | el resultado guardado |

## Archivos a tocar

| Archivo | Cambio |
|---|---|
| `package.json`, `pnpm-lock.yaml` | `pnpm add exceljs` (4.4.x, trae sus propios tipos); `pnpm remove xlsx` |
| `src/services/import.service.ts` | nueva función exportada `readWorkbookRows`; `importRoster` la usa en lugar de `XLSX.read` + `sheet_to_json` |
| `tests/roster-workbook-reader.test.ts` | nuevo: pruebas de `readWorkbookRows` (R1–R3) y de archivo inválido (R4) |
| `tests/roster-import-transaction.test.ts` | `buildWorkbook` pasa a exceljs (P2); prueba de referencia (P1); casos de `importRoster` de R2.j, R3.b y R4 vía endpoint |
| `tests/run.sh` | agregar `tests/roster-workbook-reader.test.ts` a la lista de `tsc` y a la de `node --test` |

El controller no cambia: el 400 sale del error con `status` que ya traduce `errorMiddleware`.

## Firma nueva

En `src/services/import.service.ts` (se queda en el service del import para respetar el 1:1; se
exporta solo para probarla sin base de datos):

```ts
export interface WorkbookSheet { name: string; rows: unknown[][] }

export async function readWorkbookRows(buffer: Buffer): Promise<WorkbookSheet[]>;
```

`importRoster` queda:

```ts
const sheets = await readWorkbookRows(buffer);   // antes: XLSX.read(...)
// ...año activo igual que hoy...
for (const { name: sheetName, rows } of sheets) {
  if (rows.length < 7) continue;
  // resto sin cambios: rows[5] son los encabezados, `fila ${r + 1}`, etc.
}
```

El orden se mantiene: primero se lee el libro y después se busca el año activo, como hoy. Las
variables `rows: any[][]` del recorrido pueden seguir tipadas `any[][]` con un cast en el `for`
para no tocar el resto de la función.

## `readWorkbookRows`

1. **Firma del archivo** (antes de llamar a exceljs, para no pasarle basura):
   - empieza con `D0 CF 11 E0 A1 B1 1A E1` (OLE, `.xls`) → error `.xls` (R4.g).
   - no empieza con `50 4B 03 04` (`PK\x03\x04`) → error genérico (R4.a–d).
2. `const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer)` dentro de `try`; cualquier
   excepción → error genérico (R4.e–f). Si TypeScript rechaza el `Buffer` de Node 22 en la firma de
   `load`, castear (`buffer as any`) en esa línea y nada más.
3. `wb.worksheets.length === 0` → error genérico (R4.f: un zip sin libro puede cargar sin lanzar).
4. Por cada `ws` de `wb.worksheets` (orden de pestañas; incluye ocultas, R1.a/g):
   - sin celdas (`ws.rowCount === 0` o `ws.dimensions` sin rango válido) → `rows = []` (R1.f).
   - si no, `const { top, left, bottom, right } = ws.dimensions` y se arma la matriz
     `rows[r - top][c - left]` para todo `top ≤ r ≤ bottom`, `left ≤ c ≤ right`, con
     `cellValue(ws.getCell(r, c))` (R1.b–e). Así filas vacías y anchos quedan como hoy.
5. Los errores son `Object.assign(new Error(msg), { status: 400 })`, el mismo patrón que el 400 de
   "No active academic year found".

Mensajes (constantes en el service):

- genérico: `'Archivo inválido: se espera un libro de Excel .xlsx'`
- `.xls`: `'El formato .xls no es compatible: guarda el archivo como .xlsx e intenta de nuevo'`

### `cellValue` (privada)

```ts
function cellValue(cell: ExcelJS.Cell): unknown {
  if (cell.isMerged && cell.master.address !== cell.address) return '';   // R3
  return plainValue(cell.value);
}

function plainValue(v: ExcelJS.CellValue): unknown { ... }
```

`plainValue` (recursiva, R2):

| `cell.value` de exceljs | Resultado |
|---|---|
| `null` / `undefined` | `''` |
| `string`, `number`, `boolean` | el mismo valor |
| `Date` | el mismo `Date` |
| `{ formula | sharedFormula, result }` | `plainValue(result)`; sin `result` → `''` |
| `{ richText: [{ text }] }` | concatenación de los `text` |
| `{ text, hyperlink }` | `plainValue(text)` (el `text` puede ser a su vez rich text) |
| `{ error }` | `''` |
| cualquier otro objeto | `''` (no se filtra un objeto de la librería a la matriz) |

**Celdas combinadas:** exceljs devuelve en `cell.value` de una celda esclava el valor de la celda
maestra; por eso la comprobación de `master` va antes de leer el valor. Sin ella, R3.b importaría
dos veces al mismo estudiante (`studentsUpdated` = 1 de más).

**Fechas:** exceljs convierte las celdas con formato de fecha a `Date` a medianoche UTC del día
calendario (respeta `date1904`). `importRoster` ya hace `raw.toISOString().split('T')[0]`, que con
medianoche UTC da el día correcto en cualquier zona horaria (R2.d/j). Hoy xlsx da medianoche local:
el resultado coincide en UTC y en zonas negativas (S5).

## Errores y caminos de falla

| Situación | Resultado |
|---|---|
| firma OLE | 400 mensaje `.xls`, nada escrito, sin evento |
| sin firma zip / buffer vacío | 400 genérico, nada escrito, sin evento |
| `wb.xlsx.load` lanza | 400 genérico |
| libro sin hojas | 400 genérico |
| sin año activo (libro válido) | 400 `No active academic year found`, igual que hoy |
| fallas de fila / hoja | sin cambios (savepoint por fila con sus contadores, transacción por hoja) |

## Pruebas

- `tests/roster-workbook-reader.test.ts` arma los libros con exceljs en memoria
  (`wb.xlsx.writeBuffer()`), llama a `readWorkbookRows` y compara matrices con `deepEqual` (las
  fechas, por `toISOString().slice(0, 10)`). Casos de R1, R2.a–i, R3.a y R4.a–g (con
  `assert.rejects` sobre `status` y `message`). No necesita base de datos, pero vive en la misma
  corrida de `tests/run.sh`.
- Las pruebas de R1–R3 se escriben **con xlsx todavía detrás de `readWorkbookRows`** (T2) y deben
  pasar antes y después del cambio: así quedan como evidencia de "mismo resultado". R4 cambia el
  comportamiento a propósito y se escribe junto con su código.
- En `tests/roster-import-transaction.test.ts`: la prueba de referencia de P1 (expectativas
  literales tomadas de la corrida con xlsx), R2.j, R3.b y R4.h vía `POST /api/import/roster`
  (contando filas de la institución de prueba antes y después).
- Correr la suite con `timeout 580 tests/run.sh`.

## Alternativas descartadas

- **Mantener xlsx, actualizándolo a 0.20.x desde el CDN de SheetJS.** Corrige los dos CVE, pero
  esa versión no está en npm: se instala desde una URL de tarball, fuera del flujo normal de
  `pnpm audit`/Dependabot, y la descripción pide explícitamente exceljs.
- **Dejar que exceljs repita el valor en las celdas combinadas.** Cambia el resultado del import:
  un nombre combinado en vertical crea o actualiza dos veces al mismo estudiante. Se mantiene el
  comportamiento de hoy (S4).
- **Seguir aceptando `.xls` con una segunda librería solo para BIFF.** Vuelve a meter un parser de
  formato binario sobre archivos subidos, que es justo la superficie de los CVE; la planilla del
  colegio se puede guardar como `.xlsx` (S2).
- **Leer la matriz siempre desde `A1`.** Más simple, pero corre los encabezados de fila si la hoja
  no empieza en `A1`, y cambia los números de fila de los errores (S6).
- **Usar el lector por streaming de exceljs.** No resuelve las celdas combinadas de forma directa
  y el límite de 20 MB de multer ya acota la memoria; el `load` en memoria basta.

## Fuera de alcance

- Quitar `.xls` del `accept` y del texto de ayuda del frontend (card aparte en el frontend, S2).
- Límites de tamaño descomprimido (zip bomb): el import no los tiene hoy y esta feature no los agrega.
