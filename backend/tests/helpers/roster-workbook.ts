import ExcelJS from 'exceljs';

// A roster workbook with the shape the importer reads: one sheet per course
// and the rows written as they come, so an empty cell stays empty and a
// missing cell is not written at all. A sheet can also declare the ranges
// it merges, the way Excel does with a cell that covers several ones.
export async function buildRosterWorkbook(
  sheets: Array<{ name: string; rows: unknown[][]; merges?: string[] }>,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    sheet.rows.forEach((row, rowIndex) => {
      row.forEach((value, columnIndex) => {
        if (value === undefined) return;
        worksheet.getCell(rowIndex + 1, columnIndex + 1).value = value as ExcelJS.CellValue;
      });
    });
    for (const range of sheet.merges ?? []) {
      worksheet.mergeCells(range);
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
