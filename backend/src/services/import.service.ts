import { IsNull } from 'typeorm';
import ExcelJS from 'exceljs';
import { AppDataSource } from '../data-source';
import { Course } from '../entities/Course';
import { Student } from '../entities/Student';
import { Guardian } from '../entities/Guardian';
import { Enrollment } from '../entities/Enrollment';
import { AcademicYear } from '../entities/AcademicYear';
import { buildWhatsappLink } from './guardian.service';
import { enrollmentSnapshot, lockOwner } from './enrollment.service';
import { recordEvents } from './domain-event.service';
import { assertWorkbookWithinLimits } from './workbook-zip-guard';
import type { DomainEventInput } from './domain-event.service';
import { NO_CLIENT, ClientInfo } from '../middleware/client-info';

function normalizeStr(s: string | null | undefined): string {
  return (s ?? '').toString().trim().toUpperCase();
}

// Excel guarda cédula y teléfono como número, no texto — el formato de celda les
// pone el cero inicial solo para mostrarlos (ej. "0991606679"), pero el valor real
// que se lee llega sin él. No se puede asumir un largo fijo (cédula son 10 dígitos,
// pero teléfono varía entre celular de 10 y fijo de 9) — siempre se pierde exactamente
// un solo cero inicial, nunca más, así que basta con reponerlo si falta.
function padDigits(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed) && !trimmed.startsWith('0')) {
    return '0' + trimmed;
  }
  return trimmed;
}

// Everything a sheet produces while it is written: its counters, the errors of
// its rows and the events that describe them. It all belongs to the sheet
// until its transaction commits — a sheet that rolls back takes its counters,
// its row errors and its events with it.
interface SheetWork {
  studentsCreated: number;
  studentsUpdated: number;
  guardiansUpdated: number;
  enrollmentsCreated: number;
  enrollmentsUpdated: number;
  rowErrors: string[];
  events: DomainEventInput[];
}

// A sheet of the uploaded workbook: its name and the matrix of its cells.
// The matrix starts at the top left cell of the range the sheet uses and
// every row of it has the width of that range.
export interface WorkbookSheet {
  name: string;
  rows: unknown[][];
}

// How a sheet of the workbook ended: its transaction committed, its whole
// transaction was rolled back, or it was too short to be read at all.
export type RosterSheetStatus = 'imported' | 'failed' | 'skipped';

// What one sheet of the workbook left in the report: the counters of the work
// that was committed, or zeros when the sheet was rolled back or skipped.
export interface RosterSheetReport {
  name: string;
  status: RosterSheetStatus;
  studentsCreated: number;
  studentsUpdated: number;
  enrollmentsCreated: number;
  enrollmentsUpdated: number;
  guardiansUpdated: number;
  errors: string[];
}

// The message of a file that is not a readable .xlsx workbook.
const INVALID_WORKBOOK = 'Archivo inválido: se espera un libro de Excel .xlsx';
// The message of an .xls file: the old binary format is not read anymore.
const UNSUPPORTED_XLS = 'El formato .xls no es compatible: guarda el archivo como .xlsx e intenta de nuevo';

function invalidWorkbook(message: string = INVALID_WORKBOOK): Error {
  return Object.assign(new Error(message), { status: 400 });
}

// The plain value of a cell: never an object of the reader, always the
// string, the number, the boolean, the date or the empty string it holds.
function plainValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value;
  if ('richText' in value) return value.richText.map(part => part.text).join('');
  if ('text' in value) return plainValue(value.text);
  if ('formula' in value || 'sharedFormula' in value) return plainValue(value.result);
  if ('error' in value) return '';
  return '';
}

// The value of a cell of the matrix. A merged range keeps its value in the
// cell that leads it: the other cells of the range are read as empty, the
// way Excel shows them.
function cellValue(cell: ExcelJS.Cell): unknown {
  if (cell.isMerged && cell.master.address !== cell.address) return '';
  return plainValue(cell.value);
}

// The matrix of a sheet: every row of the range it uses, with the width of
// that range. A sheet without a single cell has no rows at all.
function sheetRows(worksheet: ExcelJS.Worksheet): unknown[][] {
  if (worksheet.actualRowCount === 0) return [];

  const { top, left, bottom, right } = worksheet.dimensions;
  if (!top || !left || !bottom || !right) return [];

  const rows: unknown[][] = [];
  for (let row = top; row <= bottom; row++) {
    const values: unknown[] = [];
    for (let column = left; column <= right; column++) {
      values.push(cellValue(worksheet.getCell(row, column)));
    }
    rows.push(values);
  }
  return rows;
}

// The uploaded file is turned into the sheets it has, in the order of its
// tabs, with the plain value of every cell of the range each sheet uses.
export async function readWorkbookRows(buffer: Buffer): Promise<WorkbookSheet[]> {
  const signature = buffer.subarray(0, 8);
  // An .xls file (the old binary format) has its own signature: it is
  // refused with its own message, since it is not an .xlsx.
  if (signature.length >= 8 && signature[0] === 0xd0 && signature[1] === 0xcf
    && signature[2] === 0x11 && signature[3] === 0xe0) {
    throw invalidWorkbook(UNSUPPORTED_XLS);
  }
  // Anything that is not a zip is not a workbook at all.
  if (signature.length < 4 || signature[0] !== 0x50 || signature[1] !== 0x4b
    || signature[2] !== 0x03 || signature[3] !== 0x04) {
    throw invalidWorkbook();
  }

  assertWorkbookWithinLimits(buffer, INVALID_WORKBOOK);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
  } catch {
    // A zip that is not a readable workbook (corrupt or without a book
    // inside) is refused the same way a file that is not a zip is.
    throw invalidWorkbook();
  }
  if (workbook.worksheets.length === 0) throw invalidWorkbook();

  return workbook.worksheets.map(worksheet => ({
    name: worksheet.name,
    rows: sheetRows(worksheet),
  }));
}

export async function importRoster(institutionId: number, buffer: Buffer, createdByUserId: number | null = null, fileName: string | null = null, client: ClientInfo = NO_CLIENT): Promise<{
  coursesProcessed: number; studentsCreated: number; studentsUpdated: number;
  enrollmentsCreated: number; enrollmentsUpdated: number; guardiansUpdated: number;
  errors: string[];
  sheets: RosterSheetReport[];
}> {
  const sheets = await readWorkbookRows(buffer);

  const stats = {
    coursesProcessed: 0, studentsCreated: 0, studentsUpdated: 0,
    enrollmentsCreated: 0, enrollmentsUpdated: 0, guardiansUpdated: 0,
    errors: [] as string[],
    sheets: [] as RosterSheetReport[],
  };

  // The academic year is looked up once, before any sheet is written: an
  // import without an active year is rejected as a whole (400), the same as
  // before, and not as one failed sheet among the others.
  const activeYear = await AppDataSource.getRepository(AcademicYear)
    .findOne({ where: { institutionId, isActive: true, deletedAt: IsNull() } });
  if (!activeYear) throw Object.assign(new Error('No active academic year found'), { status: 400 });

  // Each sheet is a transaction of its own: the rows it writes and the audit
  // events that describe them commit together, so a failing event insert
  // takes that sheet back and leaves the sheets already committed alone. The
  // workbook is not held in one long transaction, so an import of many
  // courses does not keep a connection and its locks for the whole file.
  for (const sheet of sheets) {
    const sheetName = sheet.name;
    const rows = sheet.rows as any[][];
    if (rows.length < 7) {
      // Too short to hold a header row and a single student: nothing is read
      // and nothing is written, so the sheet has no counters and no errors.
      stats.sheets.push({
        name: sheetName, status: 'skipped',
        studentsCreated: 0, studentsUpdated: 0,
        enrollmentsCreated: 0, enrollmentsUpdated: 0, guardiansUpdated: 0,
        errors: [],
      });
      continue;
    }

    const headers = (rows[5] as any[]).map(h => normalizeStr(String(h)));
    const colIndexAll = (...needles: string[]) => headers.findIndex(h => needles.every(n => h.includes(n)));
    const colIndex = (name: string) => colIndexAll(name);

    const colCed    = colIndex('CEDULA');
    const colName   = colIndex('APELLIDOS');
    const colSex    = colIndex('SEXO');
    const colBirth  = colIndex('NACIMIENTO');

    // El Excel trae columnas separadas para estudiante y representante que comparten
    // la misma palabra clave (TELEFONO / CORREO) — hace falta el segundo substring
    // para no confundir el teléfono/correo del estudiante con el del representante.
    const colGuard       = colIndexAll('REPRESENTANTE', 'LEGAL');
    const colStudPhone   = colIndexAll('TELEFONO', 'ESTUDIANTE');
    const colStudEmail   = colIndexAll('CORREO', 'ESTUDIANTE');
    const colGuardPhone  = colIndexAll('TELEFONO', 'REPRESENTANTE');
    const colGuardEmail  = colIndexAll('CORREO', 'REPRESENTANTE');

    // What the sheet produces is kept aside until its transaction commits:
    // the report only counts work the database really has.
    const staged: SheetWork = {
      studentsCreated: 0, studentsUpdated: 0, guardiansUpdated: 0,
      enrollmentsCreated: 0, enrollmentsUpdated: 0,
      rowErrors: [], events: [],
    };

    try {
      await AppDataSource.transaction(async (em) => {
        const courseRepo   = em.getRepository(Course);
        const studentRepo  = em.getRepository(Student);
        const guardianRepo = em.getRepository(Guardian);
        const enrollRepo   = em.getRepository(Enrollment);

        // The owners of an enrollment are locked before any enrollment is
        // written, in the order academic year, course, student, as every other
        // enrollment writer does. A delete of one of them locks the owner first
        // and then its enrollments, so it either waits for the import or the
        // import finds the owner gone (404) instead of both deadlocking.
        await lockOwner(em, 'academicYear', activeYear.id, institutionId, 'SHARE');

        const courseName = normalizeStr(sheetName);
        let course = await courseRepo.findOne({ where: { institutionId, name: courseName, deletedAt: IsNull() } });
        if (!course) {
          course = courseRepo.create({ institutionId, name: courseName, shift: 'MATUTINA' });
          course = await courseRepo.save(course);
        } else {
          await lockOwner(em, 'course', course.id, institutionId, 'SHARE');
        }

        for (let r = 6; r < rows.length; r++) {
          const row = rows[r] as any[];
          const rawName = colName >= 0 ? normalizeStr(String(row[colName] ?? '')) : '';
          if (!rawName) continue;

          await em.query(`SAVEPOINT roster_row`);

          // What the row produces is undone with it: the savepoint takes the
          // writes back, so the counters and the events of the row go back too.
          // Otherwise the report would count work the database rolled back.
          const countersBeforeRow = {
            studentsCreated: staged.studentsCreated,
            studentsUpdated: staged.studentsUpdated,
            guardiansUpdated: staged.guardiansUpdated,
            enrollmentsCreated: staged.enrollmentsCreated,
            enrollmentsUpdated: staged.enrollmentsUpdated,
          };
          const eventsBeforeRow = staged.events.length;

          try {
            const rawCed = colCed >= 0 ? String(row[colCed] ?? '').trim() : '';
            const idNumber = rawCed ? padDigits(rawCed) : undefined;
            const gender = colSex >= 0 ? String(row[colSex] ?? '').trim().toUpperCase().charAt(0) : undefined;

            let birthDate: string | undefined;
            if (colBirth >= 0 && row[colBirth]) {
              const raw = row[colBirth];
              if (raw instanceof Date) {
                birthDate = raw.toISOString().split('T')[0];
              } else if (typeof raw === 'string' && raw.includes('/')) {
                const [d, m, y] = raw.split('/');
                birthDate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
              }
            }

            const studentPhoneRaw = colStudPhone  >= 0 ? String(row[colStudPhone]  ?? '').trim() : '';
            const studentEmail    = colStudEmail  >= 0 ? String(row[colStudEmail]  ?? '').trim() || null : null;
            const guardPhoneRaw    = colGuardPhone >= 0 ? String(row[colGuardPhone] ?? '').trim() : '';
            const guardEmail       = colGuardEmail >= 0 ? String(row[colGuardEmail] ?? '').trim() || null : null;
            const studentPhone = studentPhoneRaw ? padDigits(studentPhoneRaw) : null;
            const guardPhone    = guardPhoneRaw ? padDigits(guardPhoneRaw) : null;

            let student: Student | null = null;
            if (idNumber) student = await studentRepo.findOne({ where: { institutionId, idNumber, deletedAt: IsNull() } });
            if (!student) student = await studentRepo.findOne({ where: { institutionId, name: rawName, deletedAt: IsNull() } });

            if (student) {
              await lockOwner(em, 'student', student.id, institutionId, 'SHARE');
              student.name = rawName;
              if (idNumber)  student.idNumber  = idNumber;
              if (gender)    student.gender    = gender;
              if (birthDate) student.birthDate = birthDate;
              await studentRepo.save(student);
              staged.studentsUpdated++;
            } else {
              student = studentRepo.create({ institutionId, name: rawName, idNumber: idNumber ?? null, gender: gender ?? null, birthDate: birthDate ?? null });
              student = await studentRepo.save(student);
              staged.studentsCreated++;
            }

            let guardian: Guardian | null = null;
            if (colGuard >= 0 && row[colGuard]) {
              const guardName = normalizeStr(String(row[colGuard]));
              if (guardName) {
                guardian = await guardianRepo.findOne({ where: { institutionId, name: guardName, deletedAt: IsNull() } });
                if (!guardian) {
                  guardian = guardianRepo.create({
                    institutionId,
                    name: guardName,
                    phone: guardPhone,
                    email: guardEmail,
                    whatsappLink: buildWhatsappLink(guardPhone),
                  });
                  guardian = await guardianRepo.save(guardian);
                } else {
                  let guardianChanged = false;
                  if (guardPhone && guardian.phone !== guardPhone) {
                    guardian.phone = guardPhone;
                    guardian.whatsappLink = buildWhatsappLink(guardPhone);
                    guardianChanged = true;
                  }
                  if (guardEmail && guardian.email !== guardEmail) {
                    guardian.email = guardEmail;
                    guardianChanged = true;
                  }
                  if (guardianChanged) {
                    guardian = await guardianRepo.save(guardian);
                    staged.guardiansUpdated++;
                  }
                }
              }
            }

            const existing = await enrollRepo.findOne({
              where: {
                institutionId, studentId: student.id, courseId: course.id,
                academicYearId: activeYear.id, deletedAt: IsNull(),
              },
            });

            if (!existing) {
              const created = await enrollRepo.save(enrollRepo.create({
                institutionId,
                studentId: student.id,
                courseId: course.id,
                academicYearId: activeYear.id,
                guardianId: guardian?.id ?? null,
                studentPhone,
                studentEmail,
                createdByUserId,
              }));
              staged.enrollmentsCreated++;
              staged.events.push({
                institutionId,
                eventType: 'EnrollmentCreated',
                entityType: 'enrollment',
                entityId: created.id,
                actorUserId: createdByUserId,
                payload: { before: null, after: enrollmentSnapshot(created) },
              });
            } else {
              let enrollmentChanged = false;
              if (studentPhone && existing.studentPhone !== studentPhone) { existing.studentPhone = studentPhone; enrollmentChanged = true; }
              if (studentEmail && existing.studentEmail !== studentEmail) { existing.studentEmail = studentEmail; enrollmentChanged = true; }
              if (guardian && existing.guardianId !== guardian.id) { existing.guardianId = guardian.id; enrollmentChanged = true; }
              if (enrollmentChanged) {
                await enrollRepo.save(existing);
                staged.enrollmentsUpdated++;
              }
            }
          } catch (err: any) {
            // The row is undone on its own: the rows that came before it and the
            // ones that come after it keep their work.
            await em.query(`ROLLBACK TO SAVEPOINT roster_row`);
            staged.studentsCreated = countersBeforeRow.studentsCreated;
            staged.studentsUpdated = countersBeforeRow.studentsUpdated;
            staged.guardiansUpdated = countersBeforeRow.guardiansUpdated;
            staged.enrollmentsCreated = countersBeforeRow.enrollmentsCreated;
            staged.enrollmentsUpdated = countersBeforeRow.enrollmentsUpdated;
            staged.events.length = eventsBeforeRow;
            staged.rowErrors.push(`Hoja ${sheetName}, fila ${r + 1}: ${err.message}`);
          }

          // The savepoint is released once the row is done, so the savepoint
          // stack does not grow with every row. The release does not shrink the
          // subtransaction cache of Postgres (64 per transaction): a released
          // subtransaction stays in it until the transaction ends. What bounds
          // the cache is the transaction per sheet, since a class sheet
          // normally has fewer than 64 rows. A sheet with more than 64 written
          // rows still overflows it.
          await em.query(`RELEASE SAVEPOINT roster_row`);
        }

        // The events of the sheet travel with the rows they describe: if this
        // insert fails, the whole sheet goes back.
        await recordEvents(em, staged.events);
      });

      // Committed: the work of the sheet joins the report.
      stats.coursesProcessed++;
      stats.studentsCreated += staged.studentsCreated;
      stats.studentsUpdated += staged.studentsUpdated;
      stats.guardiansUpdated += staged.guardiansUpdated;
      stats.enrollmentsCreated += staged.enrollmentsCreated;
      stats.enrollmentsUpdated += staged.enrollmentsUpdated;
      stats.errors.push(...staged.rowErrors);
      stats.sheets.push({
        name: sheetName, status: 'imported',
        studentsCreated: staged.studentsCreated,
        studentsUpdated: staged.studentsUpdated,
        enrollmentsCreated: staged.enrollmentsCreated,
        enrollmentsUpdated: staged.enrollmentsUpdated,
        guardiansUpdated: staged.guardiansUpdated,
        errors: [...staged.rowErrors],
      });
    } catch (sheetError: any) {
      // The sheet was rolled back: its rows, its events and its counters are
      // gone, so only the sheet error survives.
      const sheetErrorText = `Hoja ${sheetName}: ${sheetError.message}`;
      stats.errors.push(sheetErrorText);
      stats.sheets.push({
        name: sheetName, status: 'failed',
        studentsCreated: 0, studentsUpdated: 0,
        enrollmentsCreated: 0, enrollmentsUpdated: 0, guardiansUpdated: 0,
        errors: [sheetErrorText],
      });
    }
  }

  // The summary event is written once every sheet is done, so it describes
  // the import as a whole. It is not part of any sheet's transaction: the
  // sheets already committed stay committed even if this write fails, and the
  // caller gets the 500 that follows.
  //
  // The errors of the report are cut to the first fifty: a workbook with
  // thousands of bad rows would make one huge event row. The count keeps the
  // real total.
  await recordEvents(AppDataSource.manager, [{
    institutionId,
    eventType: 'RosterImported',
    entityType: 'academic_year',
    entityId: activeYear.id,
    actorUserId: createdByUserId,
    payload: {
      before: null,
      after: null,
      fileName: fileName ? fileName.slice(0, 255) : null,
      summary: {
        coursesProcessed: stats.coursesProcessed,
        studentsCreated: stats.studentsCreated,
        studentsUpdated: stats.studentsUpdated,
        enrollmentsCreated: stats.enrollmentsCreated,
        enrollmentsUpdated: stats.enrollmentsUpdated,
        guardiansUpdated: stats.guardiansUpdated,
        errorCount: stats.errors.length,
        errors: stats.errors.slice(0, 50),
      },
      ip: client.ip,
      userAgent: client.userAgent,
    },
  }]);

  return stats;
}
