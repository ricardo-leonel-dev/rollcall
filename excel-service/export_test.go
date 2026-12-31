package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/xuri/excelize/v2"
)

// ── T5 — commentBoxSize bounds (R2, R3, R4, R5) ──────────────────────────────

func TestCommentBoxSize_Bounds(t *testing.T) {
	cases := []struct {
		name string
		text string
	}{
		{"short single-word note", "Nota: gripe"},
		{"single line over commentWrapCharsPerLine",
			"Nota: esta es una nota bastante larga que claramente excede el ancho maximo"},
		{"explicit newline (Nota + Justificación lines)",
			"Nota: fiebre\nJustificación: reposó dos días"},
		{"very long multi-line note",
			"Nota: el estudiante estuvo ausente por motivos de salud durante una semana completa y se le realizaron examenes medicos que confirmaron el diagnostico inicial\nJustificación: reposo medico por dos semanas con seguimiento semanal del estudiante en el consultorio y entrega de tareas via correo electronico con el apoyo de la familia y companieros"},
	}
	var (
		shortH uint
		longH  uint
	)
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w, h := commentBoxSize(tc.text)
			if w < commentMinWidth || w > commentMaxWidth {
				t.Fatalf("width out of bounds: got %d, want [%d, %d]", w, commentMinWidth, commentMaxWidth)
			}
			if h < commentMinHeight || h > commentMaxHeight {
				t.Fatalf("height out of bounds: got %d, want [%d, %d]", h, commentMinHeight, commentMaxHeight)
			}
			if i == 0 {
				shortH = h
			}
			if tc.name == "very long multi-line note" {
				longH = h
			}
		})
	}
	if shortH == 0 || longH == 0 {
		t.Fatalf("could not capture shortH/longH: shortH=%d longH=%d", shortH, longH)
	}
	if longH <= shortH {
		t.Fatalf("long multi-line height (%d) must be strictly greater than short-note height (%d)", longH, shortH)
	}
}

// ── T6 — commentBoxSize wired into AddComment produces distinct <x:Anchor>
// per-shape (R1, R6) ─────────────────────────────────────────────────────────

func TestProcessCourse_DistinctAnchorsForDifferentHeights(t *testing.T) {
	sheet, dates, _ := probeTemplate(t, 2)
	dateShort, dateLong := dates[0], dates[1]

	shortText := "Nota: gripe"
	longText := strings.Repeat("Esta es una nota larga con muchas palabras. ", 10)

	shortW, shortH := commentBoxSize(shortText)
	longW, longH := commentBoxSize(longText)
	if shortH == longH {
		t.Fatalf("test setup invariant failed: commentBoxSize returned same height %d for both texts (short=%d long=%d widths=%d/%d)", shortH, shortW, longW, shortH, longH)
	}

	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)},
		{enrollmentID: 2, studentName: "ALUMNO DOS", rosterNumber: intPtr(2)},
	}
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA", roster: roster,
		records: []absenceRecord{
			{enrollmentID: 1, date: dateShort, typ: "F", notes: shortText[len("Nota: "):]},
			{enrollmentID: 2, date: dateLong, typ: "F", notes: longText[len("Nota: "):]},
		},
	}

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, []time.Time{dateShort, dateLong}, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	entries, err := readZipEntries(p)
	if err != nil {
		t.Fatalf("readZipEntries: %v", err)
	}

	vml := findVMLDrawing(entries)
	if vml == nil {
		t.Fatalf("no xl/drawings/vmlDrawing*.vml entry in output")
	}

	reAnchor := regexp.MustCompile(`(?s)<x:Anchor>([^<]+)</x:Anchor>`)
	matches := reAnchor.FindAllSubmatch(vml, -1)
	if len(matches) != 2 {
		t.Fatalf("R6: expected 2 <x:Anchor> elements (one per shape), got %d\n--- vml ---\n%s", len(matches), vml)
	}

	anchorShort := string(matches[0][1])
	anchorLong := string(matches[1][1])
	if anchorShort == anchorLong {
		t.Fatalf("R6: both anchors identical (%q); want different geometry for different comment heights\n--- vml ---\n%s", anchorShort, vml)
	}

	// Anchors are in document order matching cd.registros iteration order:
	// ALUMNO UNO (short) first, ALUMNO DOS (long) second.
	if !strings.Contains(anchorShort, ",") || !strings.Contains(anchorLong, ",") {
		t.Fatalf("anchor content malformed: short=%q long=%q", anchorShort, anchorLong)
	}
}

// ── T7 — diagonal border on noted F/AT/J cells, not on non-noted F / styleP ─

func TestProcessCourse_DiagonalBorderOnNotedCells(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 4)
	dateFnote, dateFn, dateAT, dateJ := dates[0], dates[1], dates[2], dates[3]
	colFnote, colFn, colAT, colJ := cols[0], cols[1], cols[2], cols[3]

	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)},
		{enrollmentID: 2, studentName: "ALUMNO DOS", rosterNumber: intPtr(2)},
		{enrollmentID: 3, studentName: "ALUMNO TRES", rosterNumber: intPtr(3)},
		{enrollmentID: 4, studentName: "ALUMNO CUATRO", rosterNumber: intPtr(4)},
		{enrollmentID: 5, studentName: "ALUMNO CINCO", rosterNumber: intPtr(5)},
	}
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA", roster: roster,
		records: []absenceRecord{
			{enrollmentID: 1, date: dateFnote, typ: "F", notes: "F with note"},
			{enrollmentID: 2, date: dateFn, typ: "F"}, // F, no note
			{enrollmentID: 3, date: dateAT, typ: "AT", notes: "AT with note"},
			{enrollmentID: 4, date: dateJ, typ: "F", justified: true, notes: "J note", justificationReason: stringPtr("illness")},
			// ALUMNO CINCO has no absence record -> rangeDays fallback writes styleP at rosterFirstRow+4
		},
	}

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	days := []time.Time{dateFnote, dateFn, dateAT, dateJ}
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, days, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	// Reopen the produced temp .xlsx via excelize to inspect per-cell style.
	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("OpenFile(%s): %v", p, err)
	}
	defer f.Close()

	fnoteRef, _ := excelize.CoordinatesToCellName(colFnote, rosterFirstRow)
	fnRef, _ := excelize.CoordinatesToCellName(colFn, rosterFirstRow+1)
	atRef, _ := excelize.CoordinatesToCellName(colAT, rosterFirstRow+2)
	jRef, _ := excelize.CoordinatesToCellName(colJ, rosterFirstRow+3)
	pRef, _ := excelize.CoordinatesToCellName(colFnote, rosterFirstRow+4) // ALUMNO CINCO, no record -> styleP

	hasDiagonal := func(ref string) bool {
		t.Helper()
		idx, err := f.GetCellStyle(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellStyle(%s): %v", ref, err)
		}
		s, err := f.GetStyle(idx)
		if err != nil {
			t.Fatalf("GetStyle(%d): %v", idx, err)
		}
		for _, b := range s.Border {
			if b.Type == "diagonalUp" {
				return true
			}
		}
		return false
	}

	if !hasDiagonal(fnoteRef) {
		t.Fatalf("R7: noted F cell %s should have diagonalUp border, but does not", fnoteRef)
	}
	if !hasDiagonal(atRef) {
		t.Fatalf("R7: noted AT cell %s should have diagonalUp border, but does not", atRef)
	}
	if !hasDiagonal(jRef) {
		t.Fatalf("R7: noted J cell %s should have diagonalUp border, but does not", jRef)
	}
	if hasDiagonal(fnRef) {
		t.Fatalf("R8: non-noted F cell %s must NOT have diagonalUp border", fnRef)
	}
	if hasDiagonal(pRef) {
		t.Fatalf("R10: styleP cell %s must NOT have diagonalUp border", pRef)
	}

	// R9 — cell value is "F" for both noted-F and non-noted-F.
	if v, _ := f.GetCellValue(sheet, fnoteRef); v != "F" {
		t.Fatalf("R9: noted F cell %s value: got %q, want %q", fnoteRef, v, "F")
	}
	if v, _ := f.GetCellValue(sheet, fnRef); v != "F" {
		t.Fatalf("R9: non-noted F cell %s value: got %q, want %q", fnRef, v, "F")
	}
	// Sanity: the AT/J values still match.
	if v, _ := f.GetCellValue(sheet, atRef); v != "AT" {
		t.Fatalf("AT cell %s value: got %q, want %q", atRef, v, "AT")
	}
	if v, _ := f.GetCellValue(sheet, jRef); v != "J" {
		t.Fatalf("J cell %s value: got %q, want %q", jRef, v, "J")
	}
	if v, _ := f.GetCellValue(sheet, pRef); v != "A" {
		t.Fatalf("styleP cell %s value: got %q, want %q", pRef, v, "A")
	}
}

// ── T6 — resolveTrimesterSheetIndex (pure resolver) ──────────────────────────

func TestResolveTrimesterSheetIndex(t *testing.T) {
	cases := []struct {
		name      string
		seq       string
		qname     string
		wantIdx   int
		wantError bool
	}{
		{"both empty -> position 0 (R1)", "", "", 0, false},
		{"quarter_sequence=2 -> position 1 (R2)", "2", "", 1, false},
		{"quarter_sequence wins over quarter_name (R2)", "2", "Primer Trimestre", 1, false},
		{"quarter_sequence=abc -> error (R3)", "abc", "", 0, true},
		{"quarter_sequence=0 -> error (R4)", "0", "", 0, true},
		{"quarter_sequence=4 -> error (R4)", "4", "", 0, true},
		{"quarter_name=Tercer Trimestre -> position 2 (R5)", "", "Tercer Trimestre", 2, false},
		{"quarter_name=Cuarto Trimestre -> error (R6)", "", "Cuarto Trimestre", 0, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := resolveTrimesterSheetIndex(tc.seq, tc.qname)
			if tc.wantError {
				if err == nil {
					t.Fatalf("expected error, got nil (idx=%d)", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.wantIdx {
				t.Fatalf("index: got %d, want %d", got, tc.wantIdx)
			}
		})
	}
}

// ── T7 — selectAndKeepSheet on a synthetic 3-trimester workbook (R7) ─────────

// buildSyntheticTrimesterWorkbook builds an in-memory *excelize.File whose
// sheet list is ["1ER TRIMESTRE", "2DO TRIMESTRE", "3ER TRIMESTRE"] — mirroring
// the real plantilla_asistencia.xlsx's document order, without needing the
// 183 KB fixture on disk (per design.md "Tests" + T7).
func buildSyntheticTrimesterWorkbook(t *testing.T) *excelize.File {
	t.Helper()
	f := excelize.NewFile()
	// excelize.NewFile ships with "Sheet1"; rename it (DeleteSheet is a no-op
	// on the active default in this excelize version) and append the others
	// in document order.
	if err := f.SetSheetName("Sheet1", "1ER TRIMESTRE"); err != nil {
		t.Fatalf("SetSheetName Sheet1: %v", err)
	}
	for _, name := range []string{"2DO TRIMESTRE", "3ER TRIMESTRE"} {
		if _, err := f.NewSheet(name); err != nil {
			t.Fatalf("NewSheet %s: %v", name, err)
		}
	}
	return f
}

func TestSelectAndKeepSheet_KeepsSelectedSheetOnly(t *testing.T) {
	f := buildSyntheticTrimesterWorkbook(t)
	before := f.GetSheetList()
	if !reflect.DeepEqual(before, []string{"1ER TRIMESTRE", "2DO TRIMESTRE", "3ER TRIMESTRE"}) {
		t.Fatalf("synthetic setup: got %v, want 3-trimestre document order", before)
	}

	kept, err := selectAndKeepSheet(f, 1)
	if err != nil {
		t.Fatalf("selectAndKeepSheet: %v", err)
	}
	if kept != "2DO TRIMESTRE" {
		t.Fatalf("kept: got %q, want %q", kept, "2DO TRIMESTRE")
	}
	got := f.GetSheetList()
	want := []string{"2DO TRIMESTRE"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("after select: got %v, want %v", got, want)
	}
}

// ── T8 — out-of-range sheetIndex returns a non-nil error and does not panic ─

func TestSelectAndKeepSheet_OutOfRangeReturnsError(t *testing.T) {
	f := buildSyntheticTrimesterWorkbook(t)

	_, err := selectAndKeepSheet(f, 3)
	if err == nil {
		t.Fatalf("expected error for sheetIndex >= len(GetSheetList()), got nil")
	}
	if !strings.Contains(err.Error(), "template has") {
		t.Fatalf("error message: got %q, want it to mention the template sheet count", err.Error())
	}
}

// ── sheet writers return the excelize error instead of dropping it ───────────

func TestSheetWriters_MissingSheetReturnsError(t *testing.T) {
	f := buildSyntheticTrimesterWorkbook(t)
	cd := courseData{name: "10MO A BS", shift: "Matutina"}
	signers := []Signer{{Name: "Ana Perez", Label: "Rector"}}

	if err := writeGradeAndShift(f, "NO EXISTE", cd); err == nil {
		t.Errorf("writeGradeAndShift on a missing sheet: got nil, want an error")
	}
	if err := writeSigners(f, "NO EXISTE", signers); err == nil {
		t.Errorf("writeSigners on a missing sheet: got nil, want an error")
	}
}

// assertDirEmpty fails when dir holds any entry.
func assertDirEmpty(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read output dir: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("output dir: got %d entry/entries, want none", len(entries))
	}
}

func TestCopyFile_RemovesDstOnError(t *testing.T) {
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "temp_1_ts.xlsx")

	if err := copyFile(src, dst); err == nil {
		t.Fatalf("copyFile from a directory: got nil, want an error")
	}
	if _, err := os.Stat(dst); !os.IsNotExist(err) {
		t.Fatalf("dst after failed copyFile: stat err = %v, want not-exist (partial file left in OUTPUT_DIR)", err)
	}
}

func TestSelectAndKeepSheet_DeleteSheetErrorIsReturned(t *testing.T) {
	f := buildSyntheticTrimesterWorkbook(t)
	f.GetSheetList() // loads f.WorkBook, nil until the workbook is read
	f.WorkBook.Sheets.Sheet[1].Name = "2DO/TRIMESTRE"

	if _, err := selectAndKeepSheet(f, 0); err == nil {
		t.Fatalf("selectAndKeepSheet with an undeletable sheet: got nil, want an error")
	}
}

func TestFillSheet_StyleLimitReturnsError(t *testing.T) {
	sheet, dates, _ := probeTemplate(t, 1)
	f, err := excelize.OpenFile("plantilla_asistencia.xlsx")
	if err != nil {
		t.Fatalf("open plantilla: %v", err)
	}
	defer f.Close()
	if _, err := f.GetStyle(0); err != nil {
		t.Fatalf("GetStyle: %v", err)
	}
	xf := f.Styles.CellXfs.Xf
	for len(xf) < excelize.MaxCellStyles {
		xf = append(xf, xf[0])
	}
	f.Styles.CellXfs.Xf = xf

	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
		roster: []rosterStudent{{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)}},
	}
	if err := fillSheet(f, sheet, cd, dates, nil); err == nil {
		t.Fatalf("fillSheet with the cell style limit reached: got nil, want an error")
	}
}

func TestProcessCourse_TwoNotesOnOneCellReturnsError(t *testing.T) {
	sheet, dates, _ := probeTemplate(t, 1)
	date := dates[0]
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
		roster: []rosterStudent{{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)}},
		records: []absenceRecord{
			{enrollmentID: 1, date: date, typ: "F", notes: "primera"},
			{enrollmentID: 1, date: date, typ: "F", notes: "segunda"},
		},
	}

	outputDir := t.TempDir()
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, "dup", cd, sheet, 0, []time.Time{date}, nil)
	if err == nil {
		t.Fatalf("processCourse with two notes on one cell: got %q, want an error", p)
	}
	assertDirEmpty(t, outputDir)
}

func TestProcessCourseSheets_DeleteSheetErrorIsReturned(t *testing.T) {
	names := templateSheetNames(t)
	days, _ := probeSheet(t, names[0], 1)

	renamed := filepath.Join(t.TempDir(), "plantilla_renombrada.xlsx")
	f, err := excelize.OpenFile("plantilla_asistencia.xlsx")
	if err != nil {
		t.Fatalf("open plantilla: %v", err)
	}
	f.GetSheetList() // loads f.WorkBook, nil until the workbook is read
	f.WorkBook.Sheets.Sheet[1].Name = "2DO/TRIMESTRE"
	if err := f.SaveAs(renamed); err != nil {
		f.Close()
		t.Fatalf("SaveAs renamed template: %v", err)
	}
	f.Close()

	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
		roster: []rosterStudent{{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)}},
	}
	outputDir := t.TempDir()
	sheets := []courseSheet{{index: 0, cd: cd, days: days}}
	p, err := processCourseSheets(renamed, outputDir, "t", "full_year", 1, sheets, nil)
	if err == nil {
		t.Fatalf("processCourseSheets with an undeletable sheet: got %q, want an error", p)
	}
	assertDirEmpty(t, outputDir)
}

// ── T5 — dedupeCommentShapeIDs in isolation (R4) ─────────────────────────────

func TestDedupeCommentShapeIDs_Unit(t *testing.T) {
	tmpDir := t.TempDir()
	zipPath := filepath.Join(tmpDir, "minimal.xlsx")

	// Hand-crafted VML drawing part with 3 duplicate shape ids + 1 shared shapetype.
	vml := []byte(`<?xml version="1.0"?>` +
		`<xml xmlns:v="urn:schemas-microsoft-com:vml">` +
		`<v:shapetype id="_x0000_t202" coordsize="21600,21600"/>` +
		`<v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute"/>` +
		`<v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute"/>` +
		`<v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute"/>` +
		`</xml>`)

	entries := []zipEntry{{name: "xl/drawings/vmlDrawing1.vml", content: vml}}
	if err := writeZipEntries(zipPath, entries); err != nil {
		t.Fatalf("writeZipEntries: %v", err)
	}

	if err := dedupeCommentShapeIDs(zipPath); err != nil {
		t.Fatalf("dedupeCommentShapeIDs: %v", err)
	}

	got, err := readZipEntries(zipPath)
	if err != nil {
		t.Fatalf("readZipEntries: %v", err)
	}

	var vmlAfter []byte
	for _, e := range got {
		if e.name == "xl/drawings/vmlDrawing1.vml" {
			vmlAfter = e.content
		}
	}
	if vmlAfter == nil {
		t.Fatalf("xl/drawings/vmlDrawing1.vml missing after dedupe")
	}

	ids := reVMLShapeID.FindAll(vmlAfter, -1)
	if len(ids) != 3 {
		t.Fatalf("shape ids: got %d, want 3", len(ids))
	}
	want := []string{`id="_x0000_s1025"`, `id="_x0000_s1026"`, `id="_x0000_s1027"`}
	for i, id := range ids {
		if string(id) != want[i] {
			t.Fatalf("id[%d]: got %s, want %s", i, id, want[i])
		}
	}

	// Shared shapetype id (different prefix) is untouched.
	if !bytes.Contains(vmlAfter, []byte(`id="_x0000_t202"`)) {
		t.Fatalf("shapetype id was changed by dedupe; want it preserved")
	}
}

// ── T3, T4 helpers (processCourse against the real plantilla_asistencia.xlsx) ─

func intPtr(n int) *int          { return &n }
func stringPtr(s string) *string { return &s }

// probeTemplate returns the first n valid (month, day) pairs from the first
// sheet of plantilla_asistencia.xlsx, paired with their resolved column index.
// Year is fixed to 2026 — processCourse only consults month + day.
func probeTemplate(t *testing.T, n int) (sheet string, dates []time.Time, cols []int) {
	t.Helper()
	const templatePath = "plantilla_asistencia.xlsx"
	f, err := excelize.OpenFile(templatePath)
	if err != nil {
		t.Fatalf("open plantilla: %v", err)
	}
	defer f.Close()
	sheet = f.GetSheetList()[0]
	colMap, err := getColumnMap(f, sheet)
	if err != nil {
		t.Fatalf("getColumnMap: %v", err)
	}
	for _, month := range monthNames {
		cd, ok := colMap[month]
		if !ok {
			continue
		}
		for d := 1; d <= 31; d++ {
			c, ok := cd[d]
			if !ok {
				continue
			}
			mIdx := slices.Index(monthNames, month) + 1
			dates = append(dates, time.Date(2026, time.Month(mIdx), d, 0, 0, 0, 0, time.UTC))
			cols = append(cols, c)
			if len(dates) >= n {
				return
			}
		}
	}
	t.Fatalf("probeTemplate: only found %d valid date(s), need %d", len(dates), n)
	return
}

// findVMLDrawing returns the first xl/drawings/vmlDrawing*.vml entry from the
// given zip entries, or nil if none.
func findVMLDrawing(entries []zipEntry) []byte {
	for _, e := range entries {
		if strings.HasPrefix(e.name, "xl/drawings/vmlDrawing") && strings.HasSuffix(e.name, ".vml") {
			return e.content
		}
	}
	return nil
}

// ── T3 — F-record comment present, AT-with-empty-fields has no comment (R1, R3)

func TestProcessCourse_FRecordComment_NoCommentForATEmptyFields(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 1)
	date := dates[0]
	col := cols[0]

	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)},
		{enrollmentID: 2, studentName: "ALUMNO DOS", rosterNumber: intPtr(2)},
	}
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA", roster: roster,
		records: []absenceRecord{
			{enrollmentID: 1, date: date, typ: "F", notes: "F note"},
			{enrollmentID: 2, date: date, typ: "AT"},
		},
	}

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, []time.Time{date}, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	entries, err := readZipEntries(p)
	if err != nil {
		t.Fatalf("readZipEntries: %v", err)
	}

	var commentsXML []byte
	for _, e := range entries {
		if e.name == "xl/comments1.xml" {
			commentsXML = e.content
		}
	}
	if commentsXML == nil {
		t.Fatalf("xl/comments1.xml missing in output")
	}

	fcellRef, _ := excelize.CoordinatesToCellName(col, rosterFirstRow)
	atcellRef, _ := excelize.CoordinatesToCellName(col, rosterFirstRow+1)

	if !bytes.Contains(commentsXML, []byte(fmt.Sprintf(`ref="%s"`, fcellRef))) {
		t.Fatalf("R1: xl/comments1.xml missing comment ref for F cell %s\n--- comments1.xml ---\n%s", fcellRef, commentsXML)
	}
	if !bytes.Contains(commentsXML, []byte(`Nota: F note`)) {
		t.Fatalf("R1: xl/comments1.xml missing comment text 'Nota: F note' for F cell\n--- comments1.xml ---\n%s", commentsXML)
	}

	if bytes.Contains(commentsXML, []byte(fmt.Sprintf(`ref="%s"`, atcellRef))) {
		t.Fatalf("R3: xl/comments1.xml has comment ref for AT cell %s, want none (both fields empty)\n--- comments1.xml ---\n%s", atcellRef, commentsXML)
	}
}

// ── T4 — three records (F / AT / J) on same sheet, 3 distinct shape ids (R1, R2, R4, R5, R11)

func TestProcessCourse_F_AT_J_ThreeDistinctShapeIDs(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 3)
	// Spread the three absences across three different dates → three different
	// columns. (Same date would still work but gives identical test coverage.)
	dateF, dateAT, dateJ := dates[0], dates[1], dates[2]
	colF, colAT, colJ := cols[0], cols[1], cols[2]

	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)},
		{enrollmentID: 2, studentName: "ALUMNO DOS", rosterNumber: intPtr(2)},
		{enrollmentID: 3, studentName: "ALUMNO TRES", rosterNumber: intPtr(3)},
	}
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA", roster: roster,
		records: []absenceRecord{
			{enrollmentID: 1, date: dateF, typ: "F", notes: "F note"},
			{enrollmentID: 2, date: dateAT, typ: "AT", notes: "AT note"},
			{enrollmentID: 3, date: dateJ, typ: "F", justified: true, notes: "J note", justificationReason: stringPtr("illness")},
		},
	}

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, dates, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	entries, err := readZipEntries(p)
	if err != nil {
		t.Fatalf("readZipEntries: %v", err)
	}

	var commentsXML []byte
	for _, e := range entries {
		if e.name == "xl/comments1.xml" {
			commentsXML = e.content
		}
	}
	if commentsXML == nil {
		t.Fatalf("xl/comments1.xml missing in output")
	}

	fRef, _ := excelize.CoordinatesToCellName(colF, rosterFirstRow)
	atRef, _ := excelize.CoordinatesToCellName(colAT, rosterFirstRow+1)
	jRef, _ := excelize.CoordinatesToCellName(colJ, rosterFirstRow+2)

	type want struct {
		cellRef, text string
	}
	// Note: excelize XML-escapes the embedded newline as &#xA; when writing
	// comments1.xml, so the literal "Nota: ...\nJustificación: ..." is stored
	// with that escape. Assert the encoded form (matches the file as written).
	for _, w := range []want{
		{fRef, "Nota: F note"},
		{atRef, "Nota: AT note"},
		{jRef, "Nota: J note&#xA;Justificación: illness"},
	} {
		if !bytes.Contains(commentsXML, []byte(fmt.Sprintf(`ref="%s"`, w.cellRef))) {
			t.Fatalf("missing comment ref for cell %s\n--- comments1.xml ---\n%s", w.cellRef, commentsXML)
		}
		if !bytes.Contains(commentsXML, []byte(w.text)) {
			t.Fatalf("missing comment text %q for cell %s\n--- comments1.xml ---\n%s", w.text, w.cellRef, commentsXML)
		}
	}

	vml := findVMLDrawing(entries)
	if vml == nil {
		t.Fatalf("no xl/drawings/vmlDrawing*.vml entry in output")
	}
	ids := reVMLShapeID.FindAll(vml, -1)
	if len(ids) != 3 {
		t.Fatalf("R4: vmlDrawing shape ids: got %d, want 3\n--- vml ---\n%s", len(ids), vml)
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[string(id)] {
			t.Fatalf("R4: duplicate shape id %s after dedupe\n--- vml ---\n%s", id, vml)
		}
		seen[string(id)] = true
	}
}

// ── retiro: último día visible, filtrado de nómina y marca ───────────────────

// withdrawalUntil builds a withdrawal whose last visible day is the given date.
func withdrawalUntil(date, lastVisibleDay time.Time) *withdrawal {
	return &withdrawal{date: date, lastVisibleDay: &lastVisibleDay}
}

// wholeYearWithdrawal builds a withdrawal that is never visible.
func wholeYearWithdrawal(date time.Time) *withdrawal {
	return &withdrawal{date: date, lastVisibleDay: nil}
}

// buildRoster returns a five-student roster in the order the export shows it
// (by name); the withdrawal of each student is taken from withdrawals
// (nil = none). The students carry no roster number: the number is computed
// from the position in the visible roster, not read from the database. Each
// student gets its own enrollment id: that is what ties a student to the
// absences that belong to them.
func buildRoster(withdrawals []*withdrawal) []rosterStudent {
	names := []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"}
	roster := make([]rosterStudent, 0, len(names))
	for i, name := range names {
		roster = append(roster, rosterStudent{
			enrollmentID: i + 1,
			studentName:  name,
			withdrawal:   withdrawals[i],
		})
	}
	return roster
}

// absenceLabel describes an absence record compactly for comparisons.
func absenceLabel(rec absenceRecord) string {
	return fmt.Sprintf("%d|%s|%s", rec.enrollmentID, rec.typ, rec.date.Format("2006-01-02"))
}

func TestWithdrawalVisibleOn(t *testing.T) {
	last := time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		name       string
		withdrawal *withdrawal
		day        time.Time
		visible    bool
	}{
		{
			name:       "a withdrawal with no visible day hides every day",
			withdrawal: wholeYearWithdrawal(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)),
			day:        time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC),
			visible:    false,
		},
		{
			name:       "the day before the last visible day still counts",
			withdrawal: withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), last),
			day:        time.Date(2026, 10, 14, 0, 0, 0, 0, time.UTC),
			visible:    true,
		},
		{
			name:       "the last visible day itself still counts",
			withdrawal: withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), last),
			day:        last,
			visible:    true,
		},
		{
			name:       "the day after the last visible day does not count",
			withdrawal: withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), last),
			day:        time.Date(2026, 10, 16, 0, 0, 0, 0, time.UTC),
			visible:    false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.withdrawal.visibleOn(tc.day); got != tc.visible {
				t.Fatalf("visibleOn(%s): got %v, want %v", tc.day.Format("2006-01-02"), got, tc.visible)
			}
		})
	}
}

func TestVisibleCourseData(t *testing.T) {
	september := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	november := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	december := time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC)

	// Cada retiro se comparte entre la fila de la nómina y sus ausencias: en
	// el export real ambas salen de la misma matrícula.
	octoberWithdrawal := withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC))
	decemberWithdrawal := withdrawalUntil(december, november)
	yearLongWithdrawal := wholeYearWithdrawal(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC))

	cases := []struct {
		name         string
		from         time.Time
		roster       []rosterStudent
		records      []absenceRecord
		wantNames    []string
		wantNumbers  []int
		wantAbsences []string
	}{
		{
			name: "a withdrawal visible in the period keeps the student in the roster",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4, 5},
		},
		{
			name: "a withdrawal whose last visible day is the first day of the period keeps the student",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), september),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4, 5},
		},
		{
			name: "a withdrawal whose last visible day is the last day of the period keeps the student",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				withdrawalUntil(november, november),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4, 5},
		},
		{
			name: "a withdrawal whose last visible day is after the period keeps the student",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				withdrawalUntil(december, december),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4, 5},
		},
		{
			name: "a withdrawal whose last visible day is before the period drops the student and the rest keep consecutive numbers",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC)),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4},
		},
		{
			name: "a withdrawal for the whole year drops the student and the rest keep consecutive numbers",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				wholeYearWithdrawal(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4},
		},
		{
			name: "the period start decides who is listed",
			from: time.Date(2026, 11, 2, 0, 0, 0, 0, time.UTC),
			roster: buildRoster([]*withdrawal{
				nil, nil, nil,
				withdrawalUntil(december, time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)),
				nil,
			}),
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4},
		},
		{
			name: "an absence after the last visible day is dropped",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil, octoberWithdrawal, nil,
			}),
			records: []absenceRecord{
				{enrollmentID: 4, date: time.Date(2026, 10, 20, 0, 0, 0, 0, time.UTC), typ: "F", notes: "posterior", withdrawal: octoberWithdrawal},
			},
			wantNames:    []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers:  []int{1, 2, 3, 4, 5},
			wantAbsences: nil,
		},
		{
			name: "an absence on the last visible day is kept",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil, octoberWithdrawal, nil,
			}),
			records: []absenceRecord{
				{enrollmentID: 4, date: time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), typ: "F", withdrawal: octoberWithdrawal},
			},
			wantNames:    []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers:  []int{1, 2, 3, 4, 5},
			wantAbsences: []string{"4|F|2026-10-15"},
		},
		{
			name: "an absence between the last visible day and the withdrawal date is dropped",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil, decemberWithdrawal, nil,
			}),
			records: []absenceRecord{
				{enrollmentID: 4, date: time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC), typ: "F", withdrawal: decemberWithdrawal},
			},
			wantNames:    []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers:  []int{1, 2, 3, 4, 5},
			wantAbsences: nil,
		},
		{
			name: "a withdrawal for the whole year drops the student and all their absences",
			from: september,
			roster: buildRoster([]*withdrawal{
				nil, nil, nil, yearLongWithdrawal, nil,
			}),
			records: []absenceRecord{
				{enrollmentID: 4, date: time.Date(2026, 9, 15, 0, 0, 0, 0, time.UTC), typ: "F", withdrawal: yearLongWithdrawal},
			},
			wantNames:    []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CINCO"},
			wantNumbers:  []int{1, 2, 3, 4},
			wantAbsences: nil,
		},
		{
			name: "the absences of a dropped student never reach a student sharing their name",
			from: september,
			roster: []rosterStudent{
				{enrollmentID: 1, studentName: "PEREZ LOPEZ JUAN"},
				{enrollmentID: 2, studentName: "PEREZ LOPEZ PEDRO", withdrawal: yearLongWithdrawal},
			},
			records: []absenceRecord{
				{enrollmentID: 2, date: time.Date(2026, 9, 15, 0, 0, 0, 0, time.UTC), typ: "F", withdrawal: yearLongWithdrawal},
			},
			wantNames:    []string{"PEREZ LOPEZ JUAN"},
			wantNumbers:  []int{1},
			wantAbsences: nil,
		},
		{
			name:   "a student without withdrawal keeps everything",
			from:   september,
			roster: buildRoster([]*withdrawal{nil, nil, nil, nil, nil}),
			records: []absenceRecord{
				{enrollmentID: 4, date: time.Date(2026, 9, 15, 0, 0, 0, 0, time.UTC), typ: "F"},
				{enrollmentID: 1, date: time.Date(2026, 10, 20, 0, 0, 0, 0, time.UTC), typ: "AT"},
			},
			wantNames:   []string{"ALUMNO UNO", "ALUMNO DOS", "ALUMNO TRES", "ALUMNO CUATRO", "ALUMNO CINCO"},
			wantNumbers: []int{1, 2, 3, 4, 5},
			wantAbsences: []string{
				"4|F|2026-09-15",
				"1|AT|2026-10-20",
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cd := courseData{id: 1, name: "CURSO DE PRUEBA", roster: tc.roster, records: tc.records}
			got := visibleCourseData(cd, tc.from)

			var names []string
			var numbers []int
			for _, student := range got.roster {
				names = append(names, student.studentName)
				if student.rosterNumber != nil {
					numbers = append(numbers, *student.rosterNumber)
				}
			}
			if !reflect.DeepEqual(names, tc.wantNames) {
				t.Fatalf("roster names: got %v, want %v", names, tc.wantNames)
			}
			if !reflect.DeepEqual(numbers, tc.wantNumbers) {
				t.Fatalf("roster numbers: got %v, want %v", numbers, tc.wantNumbers)
			}

			var labels []string
			for _, rec := range got.records {
				labels = append(labels, absenceLabel(rec))
			}
			if !reflect.DeepEqual(labels, tc.wantAbsences) {
				t.Fatalf("absences: got %v, want %v", labels, tc.wantAbsences)
			}

			// The input must stay untouched: the filter returns a copy.
			if len(cd.roster) != len(tc.roster) {
				t.Fatalf("input roster was mutated: got %d entries, want %d", len(cd.roster), len(tc.roster))
			}
			if len(cd.records) != len(tc.records) {
				t.Fatalf("input absences were mutated: got %d entries, want %d", len(cd.records), len(tc.records))
			}
		})
	}
}

// El número de lista es la posición del estudiante entre los que el export
// muestra: los números van del 1 al último sin huecos, el estudiante retirado
// que todavía cuenta conserva el suyo y el que no se muestra no ocupa número.
func TestVisibleCourseData_NumbersTheVisibleRosterConsecutively(t *testing.T) {
	september := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	october := time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)

	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ALUMNO A"},
		{enrollmentID: 2, studentName: "ALUMNO B", withdrawal: withdrawalUntil(october, september)},
		{enrollmentID: 3, studentName: "ALUMNO C", withdrawal: wholeYearWithdrawal(october)},
		{enrollmentID: 4, studentName: "ALUMNO D"},
	}

	got := visibleCourseData(courseData{id: 1, name: "CURSO DE PRUEBA", roster: roster}, september)

	wantNames := []string{"ALUMNO A", "ALUMNO B", "ALUMNO D"}
	var names []string
	var numbers []int
	for _, student := range got.roster {
		names = append(names, student.studentName)
		if student.rosterNumber == nil {
			t.Fatalf("student %q has no roster number", student.studentName)
		}
		numbers = append(numbers, *student.rosterNumber)
	}
	if !reflect.DeepEqual(names, wantNames) {
		t.Fatalf("roster names: got %v, want %v", names, wantNames)
	}
	if !reflect.DeepEqual(numbers, []int{1, 2, 3}) {
		t.Fatalf("roster numbers: got %v, want [1 2 3]", numbers)
	}

	// El estudiante retirado que todavía cuenta conserva su número y su marca.
	withdrawn := got.roster[1]
	if withdrawn.withdrawal == nil {
		t.Fatalf("student %q lost its withdrawal", withdrawn.studentName)
	}
	if mark := nameWithWithdrawalMark(withdrawn); mark != "ALUMNO B (RETIRADO 15/10/2026)" {
		t.Fatalf("withdrawal mark: got %q", mark)
	}
}

func TestNameWithWithdrawalMark(t *testing.T) {
	cases := []struct {
		name    string
		student rosterStudent
		want    string
	}{
		{
			name:    "a student without withdrawal keeps the plain name",
			student: rosterStudent{studentName: "PEREZ LOPEZ JUAN", rosterNumber: intPtr(1)},
			want:    "PEREZ LOPEZ JUAN",
		},
		{
			name: "the mark shows the withdrawal date",
			student: rosterStudent{
				studentName:  "PEREZ LOPEZ JUAN",
				rosterNumber: intPtr(1),
				withdrawal:   withdrawalUntil(time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC), time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)),
			},
			want: "PEREZ LOPEZ JUAN (RETIRADO 15/10/2026)",
		},
		{
			name: "the day of the withdrawal is zero padded",
			student: rosterStudent{
				studentName:  "PEREZ LOPEZ JUAN",
				rosterNumber: intPtr(1),
				withdrawal:   withdrawalUntil(time.Date(2026, 3, 5, 0, 0, 0, 0, time.UTC), time.Date(2026, 3, 5, 0, 0, 0, 0, time.UTC)),
			},
			want: "PEREZ LOPEZ JUAN (RETIRADO 05/03/2026)",
		},
		{
			name: "the mark shows the withdrawal date, not the last visible day",
			student: rosterStudent{
				studentName:  "PEREZ LOPEZ JUAN",
				rosterNumber: intPtr(1),
				withdrawal:   withdrawalUntil(time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC), time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)),
			},
			want: "PEREZ LOPEZ JUAN (RETIRADO 10/12/2026)",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := nameWithWithdrawalMark(tc.student); got != tc.want {
				t.Fatalf("name cell: got %q, want %q", got, tc.want)
			}
		})
	}
}

// ── processCourse con estudiantes retirados ─────────────────────────────────

// commentTextFor returns the text of the comment attached to the given cell
// reference in an xl/comments1.xml payload ("" when the cell has none).
func commentTextFor(commentsXML []byte, ref string) string {
	re := regexp.MustCompile(`(?s)<comment ref="` + regexp.QuoteMeta(ref) + `"[^>]*>(.*?)</comment>`)
	m := re.FindSubmatch(commentsXML)
	if m == nil {
		return ""
	}
	tm := regexp.MustCompile(`(?s)<t[^>]*>(.*?)</t>`).FindSubmatch(m[1])
	if tm == nil {
		return ""
	}
	return string(tm[1])
}

// readCommentsPart returns the xl/comments1.xml payload of a workbook (nil
// when the workbook has no comments).
func readCommentsPart(t *testing.T, path string) []byte {
	t.Helper()
	entries, err := readZipEntries(path)
	if err != nil {
		t.Fatalf("readZipEntries(%s): %v", path, err)
	}
	for _, e := range entries {
		if e.name == "xl/comments1.xml" {
			return e.content
		}
	}
	return nil
}

// cellSnapshot is the value and style of one cell of a generated workbook.
type cellSnapshot struct {
	ref   string
	value string
	style int
}

// snapshotCells reads the value and the style of every given cell reference.
func snapshotCells(t *testing.T, path, sheet string, refs []string) []cellSnapshot {
	t.Helper()
	f, err := excelize.OpenFile(path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer f.Close()
	snapshot := make([]cellSnapshot, 0, len(refs))
	for _, ref := range refs {
		value, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		style, err := f.GetCellStyle(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellStyle(%s): %v", ref, err)
		}
		snapshot = append(snapshot, cellSnapshot{ref: ref, value: value, style: style})
	}
	return snapshot
}

func TestProcessCourse_WithdrawnStudent(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 5)
	day1, day2, day3, day4, day5 := dates[0], dates[1], dates[2], dates[3], dates[4]
	col1, col2, col3, col4 := cols[0], cols[1], cols[2], cols[3]

	withdrawalUntilDay2 := withdrawalUntil(day2, day2)
	withdrawalUntilTrimesterStart := withdrawalUntil(day4, day2)
	withdrawalAfterPeriod := withdrawalUntil(day5, day5)

	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ALUMNO RETIRADO", rosterNumber: intPtr(1), withdrawal: withdrawalUntilDay2},
		{enrollmentID: 2, studentName: "ALUMNO TRIMESTRE", rosterNumber: intPtr(2), withdrawal: withdrawalUntilTrimesterStart},
		{enrollmentID: 3, studentName: "ALUMNO POSTERIOR", rosterNumber: intPtr(3), withdrawal: withdrawalAfterPeriod},
		{enrollmentID: 4, studentName: "ALUMNO NORMAL", rosterNumber: intPtr(4)},
	}
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA", roster: roster,
		records: []absenceRecord{
			{enrollmentID: 1, date: day2, typ: "F", notes: "gripe", withdrawal: withdrawalUntilDay2},
			{enrollmentID: 1, date: day3, typ: "F", notes: "posterior al retiro", withdrawal: withdrawalUntilDay2},
			{enrollmentID: 2, date: day3, typ: "F", notes: "entre el trimestre y el retiro", withdrawal: withdrawalUntilTrimesterStart},
		},
	}

	cd = visibleCourseData(cd, day1)

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, []time.Time{day1, day2, day3, day4}, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("open %s: %v", p, err)
	}
	defer f.Close()

	value := func(row, col int) string {
		t.Helper()
		ref, _ := excelize.CoordinatesToCellName(col, row)
		v, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		return v
	}
	style := func(row, col int) int {
		t.Helper()
		ref, _ := excelize.CoordinatesToCellName(col, row)
		idx, err := f.GetCellStyle(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellStyle(%s): %v", ref, err)
		}
		return idx
	}
	nameCell := func(row int) string {
		t.Helper()
		ref, _ := excelize.CoordinatesToCellName(2, row)
		v, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		return v
	}

	// La marca del retiro va en la celda del nombre, con la fecha del retiro.
	for _, tc := range []struct {
		row  int
		want string
	}{
		{rosterFirstRow, "ALUMNO RETIRADO (RETIRADO " + day2.Format("02/01/2006") + ")"},
		{rosterFirstRow + 1, "ALUMNO TRIMESTRE (RETIRADO " + day4.Format("02/01/2006") + ")"},
		{rosterFirstRow + 2, "ALUMNO POSTERIOR (RETIRADO " + day5.Format("02/01/2006") + ")"},
		{rosterFirstRow + 3, "ALUMNO NORMAL"},
	} {
		if got := nameCell(tc.row); got != tc.want {
			t.Fatalf("name cell of row %d: got %q, want %q", tc.row, got, tc.want)
		}
	}

	// El número de lista es la posición del estudiante en la nómina exportada.
	for i, row := range []int{rosterFirstRow, rosterFirstRow + 1, rosterFirstRow + 2, rosterFirstRow + 3} {
		ref, _ := excelize.CoordinatesToCellName(1, row)
		got, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		if got != fmt.Sprintf("%d", i+1) {
			t.Fatalf("roster number of row %d: got %q, want %d", row, got, i+1)
		}
	}

	// Días: hasta el último día visible la absences manda, después la celda
	// queda en blanco y sin el estilo de presencia.
	for _, tc := range []struct {
		row  int
		want []string
	}{
		{rosterFirstRow, []string{"A", "F", "", ""}},
		{rosterFirstRow + 1, []string{"A", "A", "", ""}},
		{rosterFirstRow + 2, []string{"A", "A", "A", "A"}},
		{rosterFirstRow + 3, []string{"A", "A", "A", "A"}},
	} {
		for i, want := range tc.want {
			col := []int{col1, col2, col3, col4}[i]
			if got := value(tc.row, col); got != want {
				t.Fatalf("cell of row %d and day %d: got %q, want %q", tc.row, i+1, got, want)
			}
		}
	}

	// La celda en blanco conserva el estilo de la plantilla: ni el de la
	// ausencia ni el de la presencia.
	if style(rosterFirstRow, col3) == style(rosterFirstRow, col2) {
		t.Fatalf("blanked cell must not keep the absence style")
	}
	if style(rosterFirstRow, col3) == style(rosterFirstRow+3, col3) {
		t.Fatalf("blanked cell must not use the presence style")
	}

	// Las celdas en blanco no llevan comentario.
	commentsXML := readCommentsPart(t, p)
	if commentsXML == nil {
		t.Fatalf("xl/comments1.xml missing in output")
	}
	rowRef, _ := excelize.CoordinatesToCellName(col2, rosterFirstRow)
	if commentTextFor(commentsXML, rowRef) == "" {
		t.Fatalf("the absence on the last visible day must keep its comment")
	}
	for _, row := range []int{rosterFirstRow, rosterFirstRow + 1} {
		for _, col := range []int{col3, col4} {
			ref, _ := excelize.CoordinatesToCellName(col, row)
			if text := commentTextFor(commentsXML, ref); text != "" {
				t.Fatalf("cell %s must not carry a comment, got %q", ref, text)
			}
		}
	}
}

func TestProcessCourse_WithdrawnStudentKeepsEarlierRecords(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 3)
	day1, day2, day3 := dates[0], dates[1], dates[2]
	col1, col2, col3 := cols[0], cols[1], cols[2]

	withdrawalUntilDay3 := withdrawalUntil(day3, day3)

	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA",
		roster: []rosterStudent{
			{enrollmentID: 1, studentName: "ALUMNO RETIRADO", rosterNumber: intPtr(1), withdrawal: withdrawalUntilDay3},
			{enrollmentID: 2, studentName: "ALUMNO NORMAL", rosterNumber: intPtr(2)},
		},
		records: []absenceRecord{
			{enrollmentID: 1, date: day1, typ: "F", notes: "gripe", withdrawal: withdrawalUntilDay3},
			{enrollmentID: 1, date: day2, typ: "AT", withdrawal: withdrawalUntilDay3},
			{enrollmentID: 1, date: day3, typ: "F", justified: true, notes: "reposo", justificationReason: stringPtr("enfermedad"), withdrawal: withdrawalUntilDay3},
			{enrollmentID: 2, date: day1, typ: "F", notes: "gripe"},
			{enrollmentID: 2, date: day2, typ: "AT"},
			{enrollmentID: 2, date: day3, typ: "F", justified: true, notes: "reposo", justificationReason: stringPtr("enfermedad")},
		},
	}

	cd = visibleCourseData(cd, day1)

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, []time.Time{day1, day2, day3}, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	commentsXML := readCommentsPart(t, p)
	if commentsXML == nil {
		t.Fatalf("xl/comments1.xml missing in output")
	}

	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("open %s: %v", p, err)
	}
	defer f.Close()

	hasDiagonal := func(ref string) bool {
		t.Helper()
		idx, err := f.GetCellStyle(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellStyle(%s): %v", ref, err)
		}
		s, err := f.GetStyle(idx)
		if err != nil {
			t.Fatalf("GetStyle(%d): %v", idx, err)
		}
		for _, b := range s.Border {
			if b.Type == "diagonalUp" {
				return true
			}
		}
		return false
	}

	// Las ausencias hasta el último día visible se exportan igual que las de
	// un estudiante sin retiro.
	for i, tc := range []struct {
		col   int
		value string
	}{
		{col1, "F"},
		{col2, "AT"},
		{col3, "J"},
	} {
		withdrawnRef, _ := excelize.CoordinatesToCellName(tc.col, rosterFirstRow)
		regularRef, _ := excelize.CoordinatesToCellName(tc.col, rosterFirstRow+1)

		gotWithdrawn, err := f.GetCellValue(sheet, withdrawnRef)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", withdrawnRef, err)
		}
		gotRegular, err := f.GetCellValue(sheet, regularRef)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", regularRef, err)
		}
		if gotWithdrawn != tc.value || gotRegular != tc.value {
			t.Fatalf("record %d: withdrawn cell %s is %q and regular cell %s is %q, want %q in both", i+1, withdrawnRef, gotWithdrawn, regularRef, gotRegular, tc.value)
		}

		if hasDiagonal(withdrawnRef) != hasDiagonal(regularRef) {
			t.Fatalf("record %d: the note border of %s and %s must match", i+1, withdrawnRef, regularRef)
		}

		withdrawnText := commentTextFor(commentsXML, withdrawnRef)
		regularText := commentTextFor(commentsXML, regularRef)
		if withdrawnText != regularText {
			t.Fatalf("record %d: comment of %s is %q and comment of %s is %q, want the same text", i+1, withdrawnRef, withdrawnText, regularRef, regularText)
		}
	}
}

func TestProcessCourse_NoWithdrawalsUnchanged(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 4)
	days := dates[:4]

	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA",
		roster: []rosterStudent{
			{enrollmentID: 1, studentName: "ALUMNO UNO", rosterNumber: intPtr(1)},
			{enrollmentID: 2, studentName: "ALUMNO DOS", rosterNumber: intPtr(2)},
			{enrollmentID: 3, studentName: "ALUMNO TRES", rosterNumber: intPtr(3)},
		},
		records: []absenceRecord{
			{enrollmentID: 1, date: days[0], typ: "F", notes: "gripe"},
			{enrollmentID: 2, date: days[1], typ: "AT"},
			{enrollmentID: 3, date: days[2], typ: "F", justified: true, notes: "reposo", justificationReason: stringPtr("enfermedad")},
		},
	}

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")

	filtered := visibleCourseData(cd, days[0])
	filtered.id = 11
	pFiltered, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, filtered, sheet, 0, days, nil)
	if err != nil {
		t.Fatalf("processCourse (filtered): %v", err)
	}

	unfiltered := cd
	unfiltered.id = 12
	pUnfiltered, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, unfiltered, sheet, 0, days, nil)
	if err != nil {
		t.Fatalf("processCourse (not filtered): %v", err)
	}

	var refs []string
	for i := range 3 {
		row := rosterFirstRow + i
		for _, col := range []int{1, 2} {
			ref, _ := excelize.CoordinatesToCellName(col, row)
			refs = append(refs, ref)
		}
		for _, col := range cols[:4] {
			ref, _ := excelize.CoordinatesToCellName(col, row)
			refs = append(refs, ref)
		}
	}

	filteredCells := snapshotCells(t, pFiltered, sheet, refs)
	unfilteredCells := snapshotCells(t, pUnfiltered, sheet, refs)
	if !reflect.DeepEqual(filteredCells, unfilteredCells) {
		t.Fatalf("a course without withdrawals must export exactly as before:\nfiltered:   %+v\nnot filtered: %+v", filteredCells, unfilteredCells)
	}

	filteredComments := readCommentsPart(t, pFiltered)
	unfilteredComments := readCommentsPart(t, pUnfiltered)
	if !bytes.Equal(filteredComments, unfilteredComments) {
		t.Fatalf("the comments of a course without withdrawals must not change")
	}
}

// ── homónimos: dos estudiantes con el mismo nombre en el mismo curso ─────────

// Dos estudiantes con el mismo nombre exacto en un mismo curso son dos
// matrículas distintas: cada una recibe sus propias faltas. Con el nombre
// como única clave las dos faltas caían en la fila del último homónimo.
func TestProcessCourse_HomonymsGetTheirOwnAbsences(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 2)
	day1, day2 := dates[0], dates[1]
	col1, col2 := cols[0], cols[1]

	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A",
		shift: "MAÑANA",
		roster: []rosterStudent{
			{enrollmentID: 101, studentName: "PEREZ LOPEZ JUAN", rosterNumber: intPtr(1)},
			{enrollmentID: 102, studentName: "PEREZ LOPEZ JUAN", rosterNumber: intPtr(2)},
		},
		records: []absenceRecord{
			{enrollmentID: 101, date: day1, typ: "F", notes: "falta del primero"},
			{enrollmentID: 102, date: day2, typ: "AT", notes: "falta del segundo"},
		},
	}

	outputDir := t.TempDir()
	ts := time.Now().Format("20060102_150405")
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, ts, cd, sheet, 0, []time.Time{day1, day2}, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("open %s: %v", p, err)
	}
	defer f.Close()

	value := func(row, col int) string {
		t.Helper()
		ref, _ := excelize.CoordinatesToCellName(col, row)
		v, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		return v
	}

	// Las dos filas muestran el mismo nombre: solo la matrícula las distingue.
	for _, row := range []int{rosterFirstRow, rosterFirstRow + 1} {
		ref, _ := excelize.CoordinatesToCellName(2, row)
		got, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		if got != "PEREZ LOPEZ JUAN" {
			t.Fatalf("name cell of row %d: got %q, want %q", row, got, "PEREZ LOPEZ JUAN")
		}
	}

	// Cada falta cae en la fila de su matrícula y el día sin falta de cada uno
	// sigue siendo una A.
	for _, tc := range []struct {
		row  int
		col  int
		want string
	}{
		{rosterFirstRow, col1, "F"},
		{rosterFirstRow + 1, col2, "AT"},
		{rosterFirstRow, col2, "A"},
		{rosterFirstRow + 1, col1, "A"},
	} {
		if got := value(tc.row, tc.col); got != tc.want {
			t.Fatalf("cell of row %d and column %d: got %q, want %q", tc.row, tc.col, got, tc.want)
		}
	}

	// Cada comentario acompaña a la falta de su fila.
	commentsXML := readCommentsPart(t, p)
	if commentsXML == nil {
		t.Fatalf("xl/comments1.xml missing in output")
	}
	firstRef, _ := excelize.CoordinatesToCellName(col1, rosterFirstRow)
	secondRef, _ := excelize.CoordinatesToCellName(col2, rosterFirstRow+1)
	if got := commentTextFor(commentsXML, firstRef); !strings.Contains(got, "falta del primero") {
		t.Fatalf("comment of %s: got %q, want the note of the first student", firstRef, got)
	}
	if got := commentTextFor(commentsXML, secondRef); !strings.Contains(got, "falta del segundo") {
		t.Fatalf("comment of %s: got %q, want the note of the second student", secondRef, got)
	}
}

// ── T1 — canonical workbook dump + single-trimester golden (P1) ─────────────

var updateGolden = flag.Bool("update", false, "rewrite testdata/single_trimester_golden.txt")

const goldenPath = "testdata/single_trimester_golden.txt"

// styleKey renders the parts of a resolved style the dump compares: fill,
// borders and alignment. The style index is never dumped because styles.xml
// is not deterministic; the resolved content is.
func styleKey(s *excelize.Style) string {
	if s == nil {
		return "-"
	}
	borders := make([]string, 0, len(s.Border))
	for _, b := range s.Border {
		borders = append(borders, fmt.Sprintf("%s:%d:%s", b.Type, b.Style, b.Color))
	}
	sort.Strings(borders)
	fill := fmt.Sprintf("%s/%d/%s", s.Fill.Type, s.Fill.Pattern, strings.Join(s.Fill.Color, ","))
	align := "-"
	if s.Alignment != nil {
		align = fmt.Sprintf("%s|%s|%t", s.Alignment.Horizontal, s.Alignment.Vertical, s.Alignment.WrapText)
	}
	return fmt.Sprintf("fill=%s;border=%s;align=%s", fill, strings.Join(borders, ","), align)
}

// commentTexts maps cell reference -> comment text of one sheet.
func commentTexts(f *excelize.File, sheet string) map[string]string {
	out := map[string]string{}
	comments, err := f.GetComments(sheet)
	if err != nil {
		return out
	}
	for _, c := range comments {
		var sb strings.Builder
		for _, run := range c.Paragraph {
			sb.WriteString(run.Text)
		}
		out[c.Cell] = sb.String()
	}
	return out
}

// dumpSheetCells lists, in row-major order, every cell of the sheet dimension
// that carries a value, a style or a comment: reference, value, resolved style
// and comment text.
func dumpSheetCells(t *testing.T, f *excelize.File, sheet string) string {
	t.Helper()
	dim, err := f.GetSheetDimension(sheet)
	if err != nil {
		t.Fatalf("GetSheetDimension(%s): %v", sheet, err)
	}
	parts := strings.Split(dim, ":")
	startCol, startRow, err := excelize.CellNameToCoordinates(parts[0])
	if err != nil {
		t.Fatalf("CellNameToCoordinates(%s): %v", parts[0], err)
	}
	endCol, endRow, err := excelize.CellNameToCoordinates(parts[len(parts)-1])
	if err != nil {
		t.Fatalf("CellNameToCoordinates(%s): %v", parts[len(parts)-1], err)
	}
	comments := commentTexts(f, sheet)
	var sb strings.Builder
	for row := startRow; row <= endRow; row++ {
		for col := startCol; col <= endCol; col++ {
			ref, _ := excelize.CoordinatesToCellName(col, row)
			value, err := f.GetCellValue(sheet, ref)
			if err != nil {
				t.Fatalf("GetCellValue(%s!%s): %v", sheet, ref, err)
			}
			idx, err := f.GetCellStyle(sheet, ref)
			if err != nil {
				t.Fatalf("GetCellStyle(%s!%s): %v", sheet, ref, err)
			}
			var style *excelize.Style
			if idx != 0 {
				style, _ = f.GetStyle(idx)
			}
			comment := comments[ref]
			if value == "" && style == nil && comment == "" {
				continue
			}
			fmt.Fprintf(&sb, "%s\t%q\t%s\t%q\n", ref, value, styleKey(style), comment)
		}
	}
	return sb.String()
}

// dumpWorkbook renders a workbook as a canonical text dump: one header line
// per sheet followed by its cells. Never a byte diff — styles.xml is not
// deterministic.
func dumpWorkbook(t *testing.T, path string) string {
	t.Helper()
	f, err := excelize.OpenFile(path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer f.Close()
	var sb strings.Builder
	for _, sheet := range f.GetSheetList() {
		fmt.Fprintf(&sb, "# sheet: %s\n", sheet)
		sb.WriteString(dumpSheetCells(t, f, sheet))
	}
	return sb.String()
}

// goldenCourseData is the P1 fixture: three students plus one withdrawn, with
// a noted F, an AT and a J with reason, over the first days of the template.
func goldenCourseData(days []time.Time) courseData {
	withdrawn := withdrawalUntil(days[1], days[1])
	return courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
		roster: []rosterStudent{
			{enrollmentID: 1, studentName: "ANA"},
			{enrollmentID: 2, studentName: "BETO"},
			{enrollmentID: 3, studentName: "CARLA"},
			{enrollmentID: 4, studentName: "DIEGO", withdrawal: withdrawn},
		},
		records: []absenceRecord{
			{enrollmentID: 1, date: days[0], typ: "F", notes: "gripe"},
			{enrollmentID: 2, date: days[1], typ: "AT"},
			{enrollmentID: 3, date: days[2], typ: "F", justified: true, notes: "reposo", justificationReason: stringPtr("enfermedad")},
			{enrollmentID: 4, date: days[1], typ: "F", notes: "antes del retiro", withdrawal: withdrawn},
		},
	}
}

func TestProcessCourse_SingleTrimesterGolden(t *testing.T) {
	sheet, dates, _ := probeTemplate(t, 5)
	days := dates[:5]

	cd := visibleCourseData(goldenCourseData(days), days[0])

	outputDir := t.TempDir()
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, "golden", cd, sheet, 0, days,
		[]Signer{{Name: "Juan Perez", Title: "Rector", Label: "RECTOR"}})
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	got := dumpWorkbook(t, p)

	if *updateGolden {
		if err := os.MkdirAll(filepath.Dir(goldenPath), 0o755); err != nil {
			t.Fatalf("MkdirAll: %v", err)
		}
		if err := os.WriteFile(goldenPath, []byte(got), 0o644); err != nil {
			t.Fatalf("write golden: %v", err)
		}
		return
	}

	want, err := os.ReadFile(goldenPath)
	if err != nil {
		t.Fatalf("read golden (run with -update to generate it): %v", err)
	}
	if got != string(want) {
		t.Fatalf("the single-trimester output changed (P1):\n--- got ---\n%s\n--- want ---\n%s", got, want)
	}
}

// ── T3 — parseIntList / parseExportMode (R2a/b/g/h, R4a/b) ──────────────────

func TestParseIntList(t *testing.T) {
	cases := []struct {
		name        string
		query       map[string][]string
		wantIDs     []int
		wantPresent bool
		wantErr     string
	}{
		{name: "absent key is not present", query: map[string][]string{}, wantPresent: false},
		{name: "two ids", query: map[string][]string{"enrollment_ids": {"1,2"}}, wantIDs: []int{1, 2}, wantPresent: true},
		{name: "duplicates deduplicated in first-occurrence order (R2h)", query: map[string][]string{"enrollment_ids": {"3,1,3"}}, wantIDs: []int{3, 1}, wantPresent: true},
		{name: "empty value", query: map[string][]string{"enrollment_ids": {""}}, wantPresent: true, wantErr: "enrollment_ids debe ser una lista de enteros positivos"},
		{name: "not a number", query: map[string][]string{"enrollment_ids": {"abc"}}, wantPresent: true, wantErr: "enrollment_ids debe ser una lista de enteros positivos"},
		{name: "one malformed element", query: map[string][]string{"enrollment_ids": {"1,x"}}, wantPresent: true, wantErr: "enrollment_ids debe ser una lista de enteros positivos"},
		{name: "zero", query: map[string][]string{"enrollment_ids": {"0"}}, wantPresent: true, wantErr: "enrollment_ids debe ser una lista de enteros positivos"},
		{name: "negative", query: map[string][]string{"enrollment_ids": {"-3"}}, wantPresent: true, wantErr: "enrollment_ids debe ser una lista de enteros positivos"},
		{name: "valid id followed by zero", query: map[string][]string{"enrollment_ids": {"5,0"}}, wantPresent: true, wantErr: "enrollment_ids debe ser una lista de enteros positivos"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ids, present, err := parseIntList(tc.query, "enrollment_ids")
			if present != tc.wantPresent {
				t.Fatalf("present: got %v, want %v", present, tc.wantPresent)
			}
			if tc.wantErr != "" {
				if err == nil {
					t.Fatalf("expected error %q, got nil (ids=%v)", tc.wantErr, ids)
				}
				if err.Error() != tc.wantErr {
					t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if !reflect.DeepEqual(ids, tc.wantIDs) {
				t.Fatalf("ids: got %v, want %v", ids, tc.wantIDs)
			}
		})
	}
}

func TestParseExportMode(t *testing.T) {
	cases := []struct {
		raw     string
		want    exportMode
		wantErr string
	}{
		{raw: "quarter", want: modeQuarter},
		{raw: "full_year", want: modeFullYear},
		{raw: "custom", want: modeCustom},
		{raw: "", wantErr: "mode debe ser quarter, full_year o custom"},
		{raw: "bogus", wantErr: "mode debe ser quarter, full_year o custom"},
		{raw: "trimester", wantErr: "mode debe ser quarter, full_year o custom"},
	}
	for _, tc := range cases {
		t.Run("mode="+tc.raw, func(t *testing.T) {
			got, err := parseExportMode(tc.raw)
			if tc.wantErr != "" {
				if err == nil {
					t.Fatalf("expected error %q, got nil (mode=%d)", tc.wantErr, got)
				}
				if err.Error() != tc.wantErr {
					t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("mode: got %d, want %d", got, tc.want)
			}
		})
	}
}

// ── T4 — checkModeParams (R4 c/d/f/g/h) ─────────────────────────────────────

func TestCheckModeParams(t *testing.T) {
	cases := []struct {
		name    string
		mode    exportMode
		query   string
		wantErr string
	}{
		{name: "quarter with its param", mode: modeQuarter, query: "quarter_sequence=2"},
		{name: "quarter with quarter_name", mode: modeQuarter, query: "quarter_name=Primer+Trimestre"},
		{name: "full_year with nothing", mode: modeFullYear, query: ""},
		{name: "custom with its dates", mode: modeCustom, query: "date_from=2026-10-15&date_to=2027-01-20"},
		{name: "R4c date_from with quarter", mode: modeQuarter, query: "quarter_sequence=1&date_from=2026-09-01", wantErr: "date_from y date_to no se pueden usar con mode=quarter"},
		{name: "R4c date_to with quarter", mode: modeQuarter, query: "quarter_sequence=1&date_to=2026-09-01", wantErr: "date_from y date_to no se pueden usar con mode=quarter"},
		{name: "R4d quarter without trimester", mode: modeQuarter, query: "", wantErr: "quarter_sequence o quarter_name es obligatorio con mode=quarter"},
		{name: "R4f date_from with full_year", mode: modeFullYear, query: "date_from=2026-09-01", wantErr: "date_from y date_to no se pueden usar con mode=full_year"},
		{name: "R4f date_to with full_year", mode: modeFullYear, query: "date_to=2026-09-01", wantErr: "date_from y date_to no se pueden usar con mode=full_year"},
		{name: "R4g quarter_sequence with full_year", mode: modeFullYear, query: "quarter_sequence=1", wantErr: "quarter_sequence y quarter_name no se pueden usar con mode=full_year"},
		{name: "R4g quarter_name with full_year", mode: modeFullYear, query: "quarter_name=Primer+Trimestre", wantErr: "quarter_sequence y quarter_name no se pueden usar con mode=full_year"},
		{name: "R4h quarter_sequence with custom", mode: modeCustom, query: "date_from=2026-09-01&date_to=2026-09-05&quarter_sequence=1", wantErr: "quarter_sequence y quarter_name no se pueden usar con mode=custom"},
		{name: "R4h quarter_name with custom", mode: modeCustom, query: "date_from=2026-09-01&date_to=2026-09-05&quarter_name=Primer+Trimestre", wantErr: "quarter_sequence y quarter_name no se pueden usar con mode=custom"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			q, err := url.ParseQuery(tc.query)
			if err != nil {
				t.Fatalf("ParseQuery: %v", err)
			}
			err = checkModeParams(tc.mode, q)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("expected error %q, got nil", tc.wantErr)
			}
			if err.Error() != tc.wantErr {
				t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
			}
		})
	}
}

// ── T4 — every 400 of the endpoint, with a nil pool (R4 a–l, R2 a/b/g) ───────

func TestExportHandler_RejectsBadParams(t *testing.T) {
	const base = "institution_id=1&course_ids=1&academic_year_id=1"
	cases := []struct {
		name  string
		query string
		want  string
	}{
		{"R4a no mode", base, "mode debe ser quarter, full_year o custom"},
		{"R4a empty mode", base + "&mode=", "mode debe ser quarter, full_year o custom"},
		{"R4b mode=bogus", base + "&mode=bogus", "mode debe ser quarter, full_year o custom"},
		{"R4b mode=trimester", base + "&mode=trimester", "mode debe ser quarter, full_year o custom"},
		{"R4c quarter with date_from", base + "&mode=quarter&quarter_sequence=1&date_from=2026-09-01", "date_from y date_to no se pueden usar con mode=quarter"},
		{"R4c quarter with date_to", base + "&mode=quarter&quarter_sequence=1&date_to=2026-11-30", "date_from y date_to no se pueden usar con mode=quarter"},
		{"R4d quarter without trimester", base + "&mode=quarter", "quarter_sequence o quarter_name es obligatorio con mode=quarter"},
		{"R4e quarter_sequence=4", base + "&mode=quarter&quarter_sequence=4", "quarter_sequence debe estar entre 1 y 3"},
		{"R4e quarter_name=Cuarto", base + "&mode=quarter&quarter_name=Cuarto", "quarter_name no reconocido: Cuarto"},
		{"R4f full_year with date_from", base + "&mode=full_year&date_from=2026-09-01", "date_from y date_to no se pueden usar con mode=full_year"},
		{"R4f full_year with date_to", base + "&mode=full_year&date_to=2026-09-01", "date_from y date_to no se pueden usar con mode=full_year"},
		{"R4g full_year with quarter_sequence", base + "&mode=full_year&quarter_sequence=1", "quarter_sequence y quarter_name no se pueden usar con mode=full_year"},
		{"R4g full_year with quarter_name", base + "&mode=full_year&quarter_name=Primer+Trimestre", "quarter_sequence y quarter_name no se pueden usar con mode=full_year"},
		{"R4h custom with quarter_sequence", base + "&mode=custom&date_from=2026-09-01&date_to=2026-09-05&quarter_sequence=1", "quarter_sequence y quarter_name no se pueden usar con mode=custom"},
		{"R4h custom with quarter_name", base + "&mode=custom&date_from=2026-09-01&date_to=2026-09-05&quarter_name=Primer+Trimestre", "quarter_sequence y quarter_name no se pueden usar con mode=custom"},
		{"R4i custom without dates", base + "&mode=custom", "Formato de fecha inválido. Use AAAA-MM-DD"},
		{"R4i custom without date_to", base + "&mode=custom&date_from=2026-09-01", "Formato de fecha inválido. Use AAAA-MM-DD"},
		{"R4i custom with malformed date", base + "&mode=custom&date_from=01-09-2026&date_to=2026-09-05", "Formato de fecha inválido. Use AAAA-MM-DD"},
		{"R4j custom reversed range", base + "&mode=custom&date_from=2026-09-05&date_to=2026-09-01", "date_from no puede ser posterior a date_to"},
		{"R4k quarter_sequence=x", base + "&mode=quarter&quarter_sequence=x", "quarter_sequence inválido: x"},
		{"R4l missing institution_id", "course_ids=1&academic_year_id=1&mode=quarter&quarter_sequence=1", "institution_id, course_ids y academic_year_id deben ser enteros"},
		{"R4l course_ids not an integer", "institution_id=1&course_ids=abc&academic_year_id=1&mode=quarter&quarter_sequence=1", "institution_id, course_ids y academic_year_id deben ser enteros"},
		{"R4l missing academic_year_id", "institution_id=1&course_ids=1&mode=quarter&quarter_sequence=1", "institution_id, course_ids y academic_year_id deben ser enteros"},
		{"R2a enrollment_ids=abc", base + "&mode=quarter&quarter_sequence=1&enrollment_ids=abc", "enrollment_ids debe ser una lista de enteros positivos"},
		{"R2a enrollment_ids=1,x", base + "&mode=quarter&quarter_sequence=1&enrollment_ids=1,x", "enrollment_ids debe ser una lista de enteros positivos"},
		{"R2b enrollment_ids empty", base + "&mode=quarter&quarter_sequence=1&enrollment_ids=", "enrollment_ids debe ser una lista de enteros positivos"},
		{"R2g enrollment_ids=0", base + "&mode=quarter&quarter_sequence=1&enrollment_ids=0", "enrollment_ids debe ser una lista de enteros positivos"},
		{"R2g enrollment_ids=-3", base + "&mode=quarter&quarter_sequence=1&enrollment_ids=-3", "enrollment_ids debe ser una lista de enteros positivos"},
		{"R2g enrollment_ids=5,0", base + "&mode=quarter&quarter_sequence=1&enrollment_ids=5,0", "enrollment_ids debe ser una lista de enteros positivos"},
		{"signers not JSON", base + "&mode=quarter&quarter_sequence=1&signers=not-json", "signers no es un JSON válido"},
		{"signers truncated JSON", base + "&mode=quarter&quarter_sequence=1&signers=%5B%7B%22name%22%3A", "signers no es un JSON válido"},
		{"signers object instead of list", base + "&mode=quarter&quarter_sequence=1&signers=%7B%22name%22%3A%22Ana%22%7D", "signers no es un JSON válido"},
		{"signers list of strings", base + "&mode=quarter&quarter_sequence=1&signers=%5B%22Ana%22%5D", "signers no es un JSON válido"},
	}
	handler := exportExcelHandler(nil, "plantilla_asistencia.xlsx", t.TempDir())
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/export/excel?"+tc.query, nil)
			rec := httptest.NewRecorder()
			handler(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status: got %d, want %d (body %q)", rec.Code, http.StatusBadRequest, rec.Body.String())
			}
			if got := strings.TrimRight(rec.Body.String(), "\n"); got != tc.want {
				t.Fatalf("body: got %q, want %q", got, tc.want)
			}
		})
	}
}

// ── T5 — filterEnrollments (R1 a/b/e, R3 a/b/c) ─────────────────────────────

// filterCourseData is the R1/R3 fixture: ANA (1), BETO (2), CARLA (3), each
// with an F, already through visibleCourseData.
func filterCourseData(from time.Time, withdrawals map[int]*withdrawal) courseData {
	day := time.Date(2026, 9, 15, 0, 0, 0, 0, time.UTC)
	roster := []rosterStudent{
		{enrollmentID: 1, studentName: "ANA"},
		{enrollmentID: 2, studentName: "BETO"},
		{enrollmentID: 3, studentName: "CARLA"},
	}
	records := []absenceRecord{
		{enrollmentID: 1, date: day, typ: "F"},
		{enrollmentID: 2, date: day, typ: "F"},
		{enrollmentID: 3, date: day, typ: "F"},
	}
	if withdrawals != nil {
		for i := range roster {
			if w := withdrawals[roster[i].enrollmentID]; w != nil {
				roster[i].withdrawal = w
			}
		}
		for i := range records {
			if w := withdrawals[records[i].enrollmentID]; w != nil {
				records[i].withdrawal = w
			}
		}
	}
	return visibleCourseData(courseData{id: 1, name: "TEST COURSE", roster: roster, records: records}, from)
}

func TestFilterEnrollments(t *testing.T) {
	september := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	august := time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC)
	withdrawalDate := time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)

	cases := []struct {
		name        string
		cd          courseData
		keep        map[int]bool
		wantNames   []string
		wantNumbers []int
		wantRecords []string
	}{
		{
			name:        "R1a only BETO",
			cd:          filterCourseData(september, nil),
			keep:        map[int]bool{2: true},
			wantNames:   []string{"BETO"},
			wantNumbers: []int{2},
			wantRecords: []string{"2|F|2026-09-15"},
		},
		{
			name:        "R1b ANA and CARLA in roster order",
			cd:          filterCourseData(september, nil),
			keep:        map[int]bool{3: true, 1: true},
			wantNames:   []string{"ANA", "CARLA"},
			wantNumbers: []int{1, 3},
			wantRecords: []string{"1|F|2026-09-15", "3|F|2026-09-15"},
		},
		{
			name:        "R1e no filter keeps every visible student",
			cd:          filterCourseData(september, nil),
			keep:        nil,
			wantNames:   []string{"ANA", "BETO", "CARLA"},
			wantNumbers: []int{1, 2, 3},
			wantRecords: []string{"1|F|2026-09-15", "2|F|2026-09-15", "3|F|2026-09-15"},
		},
		{
			name: "R3c numbering counts only the visible roster",
			cd: filterCourseData(september, map[int]*withdrawal{
				1: withdrawalUntil(withdrawalDate, august),
			}),
			keep:        map[int]bool{3: true},
			wantNames:   []string{"CARLA"},
			wantNumbers: []int{2},
			wantRecords: []string{"3|F|2026-09-15"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			inputRosterLen := len(tc.cd.roster)
			inputRecordsLen := len(tc.cd.records)

			got := filterEnrollments(tc.cd, tc.keep)

			var names []string
			var numbers []int
			for _, student := range got.roster {
				names = append(names, student.studentName)
				if student.rosterNumber == nil {
					t.Fatalf("student %q lost its roster number", student.studentName)
				}
				numbers = append(numbers, *student.rosterNumber)
			}
			if !reflect.DeepEqual(names, tc.wantNames) {
				t.Fatalf("roster names: got %v, want %v", names, tc.wantNames)
			}
			if !reflect.DeepEqual(numbers, tc.wantNumbers) {
				t.Fatalf("roster numbers: got %v, want %v", numbers, tc.wantNumbers)
			}

			var labels []string
			for _, rec := range got.records {
				labels = append(labels, absenceLabel(rec))
			}
			if !reflect.DeepEqual(labels, tc.wantRecords) {
				t.Fatalf("absences: got %v, want %v", labels, tc.wantRecords)
			}

			if len(tc.cd.roster) != inputRosterLen || len(tc.cd.records) != inputRecordsLen {
				t.Fatalf("the input slices were mutated: roster %d->%d, records %d->%d", inputRosterLen, len(tc.cd.roster), inputRecordsLen, len(tc.cd.records))
			}
		})
	}
}

// ── T6 — the student filter in the written workbook (R1a, R3a) ───────────────

func TestProcessCourse_StudentFilter(t *testing.T) {
	sheet, dates, cols := probeTemplate(t, 3)
	day := dates[0]
	col := cols[0]

	cd := visibleCourseData(courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
		roster: []rosterStudent{
			{enrollmentID: 1, studentName: "ANA"},
			{enrollmentID: 2, studentName: "BETO"},
			{enrollmentID: 3, studentName: "CARLA"},
		},
		records: []absenceRecord{
			{enrollmentID: 1, date: day, typ: "F"},
			{enrollmentID: 2, date: day, typ: "F"},
			{enrollmentID: 3, date: day, typ: "F"},
		},
	}, day)
	filtered := filterEnrollments(cd, map[int]bool{2: true})

	outputDir := t.TempDir()
	p, err := processCourse("plantilla_asistencia.xlsx", outputDir, "filter", filtered, sheet, 0, []time.Time{day}, nil)
	if err != nil {
		t.Fatalf("processCourse: %v", err)
	}

	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("open %s: %v", p, err)
	}
	defer f.Close()

	value := func(row, column int) string {
		t.Helper()
		ref, _ := excelize.CoordinatesToCellName(column, row)
		v, err := f.GetCellValue(sheet, ref)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", ref, err)
		}
		return v
	}

	// R3a — the number is the position in the full visible roster, and the
	// filtered student is written from the first roster row.
	if got := value(rosterFirstRow, 1); got != "2" {
		t.Fatalf("A%d: got %q, want %q", rosterFirstRow, got, "2")
	}
	if got := value(rosterFirstRow, 2); got != "BETO" {
		t.Fatalf("B%d: got %q, want %q", rosterFirstRow, got, "BETO")
	}

	// No other roster name anywhere in the roster column.
	for row := rosterFirstRow; row <= rosterLastRow; row++ {
		name := value(row, 2)
		if name == "ANA" || name == "CARLA" {
			t.Fatalf("B%d holds %q, want no other filtered-out student", row, name)
		}
		if row > rosterFirstRow && name != "" && !strings.Contains(name, "BETO") {
			t.Fatalf("B%d holds %q, want it empty or the filtered student only", row, name)
		}
	}

	// Only BETO's F is written, with the F style.
	fRef, _ := excelize.CoordinatesToCellName(col, rosterFirstRow)
	if got := value(rosterFirstRow, col); got != "F" {
		t.Fatalf("%s: got %q, want %q", fRef, got, "F")
	}
	idx, err := f.GetCellStyle(sheet, fRef)
	if err != nil {
		t.Fatalf("GetCellStyle(%s): %v", fRef, err)
	}
	style, err := f.GetStyle(idx)
	if err != nil {
		t.Fatalf("GetStyle(%d): %v", idx, err)
	}
	if len(style.Fill.Color) == 0 || style.Fill.Color[0] != "FFC7CE" {
		t.Fatalf("%s fill: got %v, want the F fill FFC7CE", fRef, style.Fill.Color)
	}

	// The rows of ANA and CARLA are gone, so their F cells are not written.
	for row := rosterFirstRow + 1; row <= rosterLastRow; row++ {
		if got := value(row, col); got == "F" {
			t.Fatalf("row %d holds an F in %s, want no absence of a filtered-out student", row, fRef)
		}
	}
}

// ── T7 — rangos por modo (R5, R6, R7) ───────────────────────────────────────

func day(s string) time.Time {
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		panic(err)
	}
	return t
}

func allQuarters() []quarterRange {
	return []quarterRange{
		{sequence: 1, start: day("2026-09-01"), end: day("2026-11-30")},
		{sequence: 2, start: day("2026-12-01"), end: day("2027-02-28")},
		{sequence: 3, start: day("2027-03-01"), end: day("2027-06-30")},
	}
}

func quartersWithout(seqs ...int) []quarterRange {
	skip := map[int]bool{}
	for _, s := range seqs {
		skip[s] = true
	}
	var out []quarterRange
	for _, q := range allQuarters() {
		if !skip[q.sequence] {
			out = append(out, q)
		}
	}
	return out
}

func checkSheetRange(t *testing.T, got sheetRange, wantIndex int, wantFrom, wantTo, wantVisibleFrom string, wantEmpty bool) {
	t.Helper()
	if got.index != wantIndex {
		t.Fatalf("index: got %d, want %d", got.index, wantIndex)
	}
	if got.empty != wantEmpty {
		t.Fatalf("empty: got %v, want %v", got.empty, wantEmpty)
	}
	if !got.visibleFrom.Equal(day(wantVisibleFrom)) {
		t.Fatalf("visibleFrom: got %s, want %s", got.visibleFrom.Format("2006-01-02"), wantVisibleFrom)
	}
	if wantEmpty {
		if got.days != nil {
			t.Fatalf("an empty sheet must write no attendance data, got %d day(s)", len(got.days))
		}
		return
	}
	if !got.from.Equal(day(wantFrom)) || !got.to.Equal(day(wantTo)) {
		t.Fatalf("range: got %s..%s, want %s..%s", got.from.Format("2006-01-02"), got.to.Format("2006-01-02"), wantFrom, wantTo)
	}
	if want := businessDays(day(wantFrom), day(wantTo)); len(got.days) != len(want) {
		t.Fatalf("days: got %d, want %d", len(got.days), len(want))
	}
}

func TestQuarterModeRange(t *testing.T) {
	cases := []struct {
		name        string
		quarters    []quarterRange
		seq         int
		wantIndex   int
		wantFrom    string
		wantTo      string
		wantVisible string
		wantErr     string
	}{
		{name: "R5a trimester 2", quarters: allQuarters(), seq: 2, wantIndex: 1, wantFrom: "2026-12-01", wantTo: "2027-02-28", wantVisible: "2026-12-01"},
		{name: "R5b trimester 3", quarters: allQuarters(), seq: 3, wantIndex: 2, wantFrom: "2027-03-01", wantTo: "2027-06-30", wantVisible: "2027-03-01"},
		{name: "R5c trimester 2 not configured", quarters: quartersWithout(2), seq: 2, wantErr: "El trimestre 2 no tiene fechas configuradas en el año lectivo"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := quarterModeRange(tc.quarters, tc.seq)
			if tc.wantErr != "" {
				if err == nil {
					t.Fatalf("expected error %q, got nil", tc.wantErr)
				}
				if err.Error() != tc.wantErr {
					t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			checkSheetRange(t, got, tc.wantIndex, tc.wantFrom, tc.wantTo, tc.wantVisible, false)
		})
	}
}

func TestFullYearRanges(t *testing.T) {
	t.Run("R6a the three full trimesters", func(t *testing.T) {
		sheets, start, end, err := fullYearRanges(allQuarters())
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(sheets) != 3 {
			t.Fatalf("sheets: got %d, want 3", len(sheets))
		}
		checkSheetRange(t, sheets[0], 0, "2026-09-01", "2026-11-30", "2026-09-01", false)
		checkSheetRange(t, sheets[1], 1, "2026-12-01", "2027-02-28", "2026-12-01", false)
		checkSheetRange(t, sheets[2], 2, "2027-03-01", "2027-06-30", "2027-03-01", false)
		if !start.Equal(day("2026-09-01")) || !end.Equal(day("2027-06-30")) {
			t.Fatalf("year range: got %s..%s, want 2026-09-01..2027-06-30", start.Format("2006-01-02"), end.Format("2006-01-02"))
		}
	})

	t.Run("R6b trimester 2 not configured is an empty sheet visible from the year start", func(t *testing.T) {
		sheets, start, end, err := fullYearRanges(quartersWithout(2))
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(sheets) != 3 {
			t.Fatalf("sheets: got %d, want 3", len(sheets))
		}
		checkSheetRange(t, sheets[0], 0, "2026-09-01", "2026-11-30", "2026-09-01", false)
		checkSheetRange(t, sheets[1], 1, "", "", "2026-09-01", true)
		checkSheetRange(t, sheets[2], 2, "2027-03-01", "2027-06-30", "2027-03-01", false)
		if !start.Equal(day("2026-09-01")) || !end.Equal(day("2027-06-30")) {
			t.Fatalf("year range: got %s..%s", start.Format("2006-01-02"), end.Format("2006-01-02"))
		}
	})

	t.Run("R6c trimester 3 not configured ends the year at trimester 2", func(t *testing.T) {
		sheets, start, end, err := fullYearRanges(quartersWithout(3))
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		checkSheetRange(t, sheets[2], 2, "", "", "2026-09-01", true)
		if !start.Equal(day("2026-09-01")) || !end.Equal(day("2027-02-28")) {
			t.Fatalf("year range: got %s..%s, want 2026-09-01..2027-02-28", start.Format("2006-01-02"), end.Format("2006-01-02"))
		}
	})

	t.Run("R6d no trimester configured", func(t *testing.T) {
		_, _, _, err := fullYearRanges(nil)
		want := "El año lectivo no tiene trimestres configurados"
		if err == nil {
			t.Fatalf("expected error %q, got nil", want)
		}
		if err.Error() != want {
			t.Fatalf("error: got %q, want %q", err.Error(), want)
		}
	})
}

func TestCustomRanges(t *testing.T) {
	type wantSheet struct {
		index    int
		from, to string
		visible  string
	}
	cases := []struct {
		name     string
		quarters []quarterRange
		from, to string
		want     []wantSheet
		wantErr  string
	}{
		{
			name: "R7a across Q1 and Q2", quarters: allQuarters(), from: "2026-10-15", to: "2027-01-20",
			want: []wantSheet{
				{index: 0, from: "2026-10-15", to: "2026-11-30", visible: "2026-10-15"},
				{index: 1, from: "2026-12-01", to: "2027-01-20", visible: "2026-12-01"},
			},
		},
		{
			name: "R7b inside Q1", quarters: allQuarters(), from: "2026-09-10", to: "2026-09-20",
			want: []wantSheet{
				{index: 0, from: "2026-09-10", to: "2026-09-20", visible: "2026-09-10"},
			},
		},
		{
			name: "R7c the gap between Q1 and Q2 gets no data",
			quarters: []quarterRange{
				{sequence: 1, start: day("2026-09-01"), end: day("2026-11-20")},
				{sequence: 2, start: day("2026-12-01"), end: day("2027-02-28")},
			},
			from: "2026-11-15", to: "2026-12-05",
			want: []wantSheet{
				{index: 0, from: "2026-11-15", to: "2026-11-20", visible: "2026-11-15"},
				{index: 1, from: "2026-12-01", to: "2026-12-05", visible: "2026-12-01"},
			},
		},
		{
			name: "R7d after every quarter", quarters: allQuarters(), from: "2027-07-05", to: "2027-07-20",
			wantErr: "El rango 2027-07-05 a 2027-07-20 no cruza ningún trimestre configurado",
		},
		{
			name: "R7e starting before Q1", quarters: allQuarters(), from: "2026-08-01", to: "2026-09-05",
			want: []wantSheet{
				{index: 0, from: "2026-09-01", to: "2026-09-05", visible: "2026-09-01"},
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := customRanges(tc.quarters, day(tc.from), day(tc.to))
			if tc.wantErr != "" {
				if err == nil {
					t.Fatalf("expected error %q, got nil", tc.wantErr)
				}
				if err.Error() != tc.wantErr {
					t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
				}
				if got != nil {
					t.Fatalf("a 422 must produce no sheet, got %d", len(got))
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(got) != len(tc.want) {
				t.Fatalf("sheets: got %d, want %d", len(got), len(tc.want))
			}
			for i, want := range tc.want {
				checkSheetRange(t, got[i], want.index, want.from, want.to, want.visible, false)
			}
		})
	}
}

// ── T8 — curso sin estudiantes (R9) ─────────────────────────────────────────

func TestEmptyCoursesError(t *testing.T) {
	// hasRows de un curso es el OR de sus hojas: tener fila en una sola hoja
	// basta para que el curso no esté vacío (R9d).
	hasRows := func(sheets ...bool) bool {
		for _, has := range sheets {
			if has {
				return true
			}
		}
		return false
	}

	cases := []struct {
		name    string
		names   []string
		rows    []bool
		wantErr string
	}{
		{name: "every course has rows", names: []string{"10MO A", "10MO B"}, rows: []bool{true, true}},
		{name: "one empty course", names: []string{"10MO A"}, rows: []bool{false}, wantErr: "El curso 10MO A no tiene estudiantes para exportar"},
		{name: "one empty among several", names: []string{"10MO A", "10MO B"}, rows: []bool{true, false}, wantErr: "El curso 10MO B no tiene estudiantes para exportar"},
		{name: "two empty courses keep input order", names: []string{"10MO A", "10MO B"}, rows: []bool{false, false}, wantErr: "Los cursos 10MO A, 10MO B no tienen estudiantes para exportar"},
		{name: "a course with rows in only one sheet is not empty", names: []string{"10MO A"}, rows: []bool{hasRows(false, false, true)}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := emptyCoursesError(tc.names, tc.rows)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("expected error %q, got nil", tc.wantErr)
			}
			if err.Error() != tc.wantErr {
				t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
			}
		})
	}
}

// ── T9 — processCourseSheets (R6a/b/e/f, R7a/b, R1c/d) ──────────────────────

func templateSheetNames(t *testing.T) []string {
	t.Helper()
	f, err := excelize.OpenFile("plantilla_asistencia.xlsx")
	if err != nil {
		t.Fatalf("open plantilla: %v", err)
	}
	defer f.Close()
	return f.GetSheetList()
}

// probeSheet returns the first n valid (month, day) pairs of one sheet of the
// template, in monthNames order, with the year fixed to 2026.
func probeSheet(t *testing.T, sheet string, n int) (dates []time.Time, cols []int) {
	t.Helper()
	f, err := excelize.OpenFile("plantilla_asistencia.xlsx")
	if err != nil {
		t.Fatalf("open plantilla: %v", err)
	}
	defer f.Close()
	colMap, err := getColumnMap(f, sheet)
	if err != nil {
		t.Fatalf("getColumnMap(%s): %v", sheet, err)
	}
	for _, month := range monthNames {
		days, ok := colMap[month]
		if !ok {
			continue
		}
		for d := 1; d <= 31; d++ {
			c, ok := days[d]
			if !ok {
				continue
			}
			mIdx := slices.Index(monthNames, month) + 1
			dates = append(dates, time.Date(2026, time.Month(mIdx), d, 0, 0, 0, 0, time.UTC))
			cols = append(cols, c)
			if len(dates) >= n {
				return
			}
		}
	}
	t.Fatalf("probeSheet(%s): only found %d valid date(s), need %d", sheet, len(dates), n)
	return
}

// probeSheetMonth returns the first n valid (month, day) pairs of one month of
// one sheet of the template, with the year fixed to 2026.
func probeSheetMonth(t *testing.T, sheet, month string, n int) (dates []time.Time, cols []int) {
	t.Helper()
	f, err := excelize.OpenFile("plantilla_asistencia.xlsx")
	if err != nil {
		t.Fatalf("open plantilla: %v", err)
	}
	defer f.Close()
	colMap, err := getColumnMap(f, sheet)
	if err != nil {
		t.Fatalf("getColumnMap(%s): %v", sheet, err)
	}
	days, ok := colMap[month]
	if !ok {
		t.Fatalf("sheet %s has no %s columns", sheet, month)
	}
	mIdx := slices.Index(monthNames, month) + 1
	for d := 1; d <= 31 && len(dates) < n; d++ {
		c, ok := days[d]
		if !ok {
			continue
		}
		dates = append(dates, time.Date(2026, time.Month(mIdx), d, 0, 0, 0, 0, time.UTC))
		cols = append(cols, c)
	}
	if len(dates) < n {
		t.Fatalf("probeSheetMonth(%s, %s): only found %d valid date(s), need %d", sheet, month, len(dates), n)
	}
	return
}

// sheetsCourseData is the T9 fixture: ANA, BETO, CARLA and a withdrawn DIEGO
// whose last visible day is the first day of the second sheet, plus one noted
// F and one noted AT per sheet.
func sheetsCourseData(days [][]time.Time) courseData {
	withdrawn := withdrawalUntil(days[1][0], days[1][0])
	cd := courseData{
		id: 1, name: "TEST COURSE", fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
		roster: []rosterStudent{
			{enrollmentID: 1, studentName: "ANA"},
			{enrollmentID: 2, studentName: "BETO"},
			{enrollmentID: 3, studentName: "CARLA"},
			{enrollmentID: 4, studentName: "DIEGO", withdrawal: withdrawn},
		},
	}
	for i := range days {
		cd.records = append(cd.records,
			absenceRecord{enrollmentID: 2, date: days[i][0], typ: "F", notes: "falta"},
			absenceRecord{enrollmentID: 3, date: days[i][1], typ: "AT", notes: "atraso"},
		)
	}
	return cd
}

func TestProcessCourseSheets(t *testing.T) {
	names := templateSheetNames(t)
	if len(names) != 3 {
		t.Fatalf("template sheets: got %v, want 3 trimester sheets", names)
	}
	// Un mes por hoja, en orden cronologico: MAYO, AGOSTO y NOVIEMBRE, que son
	// los meses que cada hoja del template tiene en su mapa de columnas.
	sheetMonths := []string{"MAYO", "AGOSTO", "NOVIEMBRE"}
	days := make([][]time.Time, len(names))
	for i, name := range names {
		days[i], _ = probeSheetMonth(t, name, sheetMonths[i], 3)
	}
	base := sheetsCourseData(days)
	signers := []Signer{{Name: "Juan Perez", Title: "Rector", Label: "RECTOR"}}

	sheetData := func(i int, keep map[int]bool) courseData {
		return filterEnrollments(visibleCourseData(base, days[i][0]), keep)
	}

	t.Run("R6a every sheet equals processCourse for that trimester", func(t *testing.T) {
		var sheets []courseSheet
		for i := range names {
			sheets = append(sheets, courseSheet{index: i, cd: sheetData(i, nil), days: days[i]})
		}
		p, err := processCourseSheets("plantilla_asistencia.xlsx", t.TempDir(), "t9", "full_year", 1, sheets, signers)
		if err != nil {
			t.Fatalf("processCourseSheets: %v", err)
		}
		f, err := excelize.OpenFile(p)
		if err != nil {
			t.Fatalf("open %s: %v", p, err)
		}
		defer f.Close()
		if got := f.GetSheetList(); !reflect.DeepEqual(got, names) {
			t.Fatalf("sheets: got %v, want %v (template names and order)", got, names)
		}
		if got := f.GetActiveSheetIndex(); got != 0 {
			t.Fatalf("active sheet: got %d, want 0 (file opens on the first sheet)", got)
		}
		for i, name := range names {
			got := dumpSheetCells(t, f, name)
			single, err := processCourse("plantilla_asistencia.xlsx", t.TempDir(), "t9", sheetData(i, nil), name, i, days[i], signers)
			if err != nil {
				t.Fatalf("processCourse(%s): %v", name, err)
			}
			sf, err := excelize.OpenFile(single)
			if err != nil {
				t.Fatalf("open %s: %v", single, err)
			}
			want := dumpSheetCells(t, sf, sf.GetSheetList()[0])
			sf.Close()
			if got != want {
				t.Fatalf("sheet %s differs from the single-trimester export", name)
			}
		}
	})

	t.Run("R6b a sheet without days keeps header, roster and signers but writes no marks or comments", func(t *testing.T) {
		sheets := []courseSheet{
			{index: 0, cd: sheetData(0, nil), days: days[0]},
			{index: 1, cd: sheetData(1, nil), days: nil},
			{index: 2, cd: sheetData(2, nil), days: days[2]},
		}
		p, err := processCourseSheets("plantilla_asistencia.xlsx", t.TempDir(), "t9b", "full_year", 1, sheets, signers)
		if err != nil {
			t.Fatalf("processCourseSheets: %v", err)
		}
		f, err := excelize.OpenFile(p)
		if err != nil {
			t.Fatalf("open %s: %v", p, err)
		}
		defer f.Close()

		value := func(sheet, ref string) string {
			t.Helper()
			v, err := f.GetCellValue(sheet, ref)
			if err != nil {
				t.Fatalf("GetCellValue(%s!%s): %v", sheet, ref, err)
			}
			return v
		}

		if got := value(names[1], "B11"); got != "ANA" {
			t.Fatalf("roster of the empty sheet: B11 = %q, want ANA", got)
		}
		if got := value(names[1], "C9"); got == "" {
			t.Fatalf("the empty sheet must keep the grade header (C9)")
		}
		if got := value(names[1], "B9"); got != "MAÑANA" {
			t.Fatalf("the empty sheet must keep the shift header (B9), got %q", got)
		}
		if got := value(names[1], "BL44"); got != "RECTOR JUAN PEREZ" {
			t.Fatalf("the empty sheet must keep the signers (BL44), got %q", got)
		}

		dump := dumpSheetCells(t, f, names[1])
		for _, line := range strings.Split(strings.TrimRight(dump, "\n"), "\n") {
			fields := strings.Split(line, "\t")
			if len(fields) != 4 {
				continue
			}
			if fields[1] == "\"F\"" || fields[1] == "\"AT\"" || fields[1] == "\"J\"" {
				t.Fatalf("the empty sheet must write no mark, got %s", line)
			}
			if fields[3] != "\"\"" {
				t.Fatalf("the empty sheet must write no comment, got %s", line)
			}
		}
	})

	t.Run("R6e the withdrawn student is listed in sheets 1 and 2 only, and sheet 3 renumbers", func(t *testing.T) {
		var sheets []courseSheet
		for i := range names {
			sheets = append(sheets, courseSheet{index: i, cd: sheetData(i, nil), days: days[i]})
		}
		p, err := processCourseSheets("plantilla_asistencia.xlsx", t.TempDir(), "t9c", "full_year", 1, sheets, signers)
		if err != nil {
			t.Fatalf("processCourseSheets: %v", err)
		}
		f, err := excelize.OpenFile(p)
		if err != nil {
			t.Fatalf("open %s: %v", p, err)
		}
		defer f.Close()

		cell := func(sheet string, col, row int) string {
			t.Helper()
			ref, _ := excelize.CoordinatesToCellName(col, row)
			v, err := f.GetCellValue(sheet, ref)
			if err != nil {
				t.Fatalf("GetCellValue(%s!%s): %v", sheet, ref, err)
			}
			return v
		}

		for _, sheet := range names[:2] {
			if got := cell(sheet, 2, rosterFirstRow+3); !strings.Contains(got, "DIEGO (RETIRADO") {
				t.Fatalf("sheet %s must list the withdrawn student, got %q", sheet, got)
			}
			if got := cell(sheet, 1, rosterFirstRow+3); got != "4" {
				t.Fatalf("sheet %s: the withdrawn student keeps number 4, got %q", sheet, got)
			}
		}
		for row := rosterFirstRow; row <= rosterLastRow; row++ {
			if strings.Contains(cell(names[2], 2, row), "DIEGO") {
				t.Fatalf("sheet %s must not list the withdrawn student (row %d)", names[2], row)
			}
		}
		for i, want := range []string{"1", "2", "3"} {
			if got := cell(names[2], 1, rosterFirstRow+i); got != want {
				t.Fatalf("sheet %s row %d: got %q, want %q (renumbered without the withdrawn student)", names[2], rosterFirstRow+i, got, want)
			}
		}
	})

	t.Run("R7a/R7b a 2-sheet call keeps two sheets and a 1-sheet call keeps one", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			indexes []int
			want    []string
		}{
			{name: "R7a two sheets", indexes: []int{0, 1}, want: names[:2]},
			{name: "R7b one sheet", indexes: []int{0}, want: names[:1]},
		} {
			t.Run(tc.name, func(t *testing.T) {
				var sheets []courseSheet
				for _, i := range tc.indexes {
					sheets = append(sheets, courseSheet{index: i, cd: sheetData(i, nil), days: days[i]})
				}
				p, err := processCourseSheets("plantilla_asistencia.xlsx", t.TempDir(), "t9d", "custom", 1, sheets, signers)
				if err != nil {
					t.Fatalf("processCourseSheets: %v", err)
				}
				f, err := excelize.OpenFile(p)
				if err != nil {
					t.Fatalf("open %s: %v", p, err)
				}
				defer f.Close()
				if got := f.GetSheetList(); !reflect.DeepEqual(got, tc.want) {
					t.Fatalf("sheets: got %v, want %v", got, tc.want)
				}
			})
		}
	})

	t.Run("R6f no external links and unique comment shape ids per sheet", func(t *testing.T) {
		var sheets []courseSheet
		for i := range names {
			sheets = append(sheets, courseSheet{index: i, cd: sheetData(i, nil), days: days[i]})
		}
		p, err := processCourseSheets("plantilla_asistencia.xlsx", t.TempDir(), "t9e", "full_year", 1, sheets, signers)
		if err != nil {
			t.Fatalf("processCourseSheets: %v", err)
		}
		entries, err := readZipEntries(p)
		if err != nil {
			t.Fatalf("readZipEntries: %v", err)
		}
		for _, e := range entries {
			if strings.HasPrefix(e.name, "xl/externalLinks") {
				t.Fatalf("the file must not keep an external links part, found %s", e.name)
			}
		}
		vmls := 0
		for _, e := range entries {
			if !strings.HasPrefix(e.name, "xl/drawings/vmlDrawing") || !strings.HasSuffix(e.name, ".vml") {
				continue
			}
			vmls++
			seen := map[string]bool{}
			for _, id := range reVMLShapeID.FindAll(e.content, -1) {
				if seen[string(id)] {
					t.Fatalf("%s has a duplicate shape id %s", e.name, id)
				}
				seen[string(id)] = true
			}
		}
		if vmls != len(names) {
			t.Fatalf("vmlDrawing parts: got %d, want one per sheet (%d)", vmls, len(names))
		}
	})

	t.Run("R1c/R1d the filter writes only the filtered student, and one withdrawn before the third trimester only in sheets 1 and 2", func(t *testing.T) {
		keep := map[int]bool{4: true}
		var sheets []courseSheet
		for i := range names {
			sheets = append(sheets, courseSheet{index: i, cd: sheetData(i, keep), days: days[i]})
		}
		p, err := processCourseSheets("plantilla_asistencia.xlsx", t.TempDir(), "t9f", "full_year", 1, sheets, signers)
		if err != nil {
			t.Fatalf("processCourseSheets: %v", err)
		}
		f, err := excelize.OpenFile(p)
		if err != nil {
			t.Fatalf("open %s: %v", p, err)
		}
		defer f.Close()

		cell := func(sheet string, col, row int) string {
			t.Helper()
			ref, _ := excelize.CoordinatesToCellName(col, row)
			v, err := f.GetCellValue(sheet, ref)
			if err != nil {
				t.Fatalf("GetCellValue(%s!%s): %v", sheet, ref, err)
			}
			return v
		}

		for _, sheet := range names[:2] {
			if got := cell(sheet, 2, rosterFirstRow); !strings.Contains(got, "DIEGO") {
				t.Fatalf("sheet %s must list the filtered student in row 11, got %q", sheet, got)
			}
		}
		for row := rosterFirstRow; row <= rosterLastRow; row++ {
			if got := cell(names[2], 2, row); got != "" {
				t.Fatalf("sheet %s row %d must be empty (the filtered student is not visible), got %q", names[2], row, got)
			}
		}
		for _, sheet := range names {
			for row := rosterFirstRow; row <= rosterLastRow; row++ {
				got := cell(sheet, 2, row)
				if got != "" && !strings.Contains(got, "DIEGO") {
					t.Fatalf("sheet %s row %d holds %q, want only the filtered student", sheet, row, got)
				}
			}
		}
	})
}

// ── T10 — nombres de entradas y zip (R8c/d/e) ───────────────────────────────

func TestUniqueEntryNames(t *testing.T) {
	cases := []struct {
		name  string
		input []string
		want  []string
	}{
		{name: "no repeats stay unchanged", input: []string{"a.xlsx", "b.xlsx"}, want: []string{"a.xlsx", "b.xlsx"}},
		{name: "three repeats", input: []string{"X.xlsx", "X.xlsx", "X.xlsx"}, want: []string{"X.xlsx", "X_2.xlsx", "X_3.xlsx"}},
		{name: "two different names and a repeat", input: []string{"X.xlsx", "Y.xlsx", "X.xlsx"}, want: []string{"X.xlsx", "Y.xlsx", "X_2.xlsx"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := uniqueEntryNames(tc.input); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("names: got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestWriteZip(t *testing.T) {
	dir := t.TempDir()
	first := filepath.Join(dir, "first.xlsx")
	second := filepath.Join(dir, "second.xlsx")
	if err := os.WriteFile(first, []byte("contenido uno"), 0o644); err != nil {
		t.Fatalf("write first: %v", err)
	}
	if err := os.WriteFile(second, []byte("contenido dos"), 0o644); err != nil {
		t.Fatalf("write second: %v", err)
	}

	dst := filepath.Join(dir, "out.zip")
	if err := writeZip(dst, []string{first, second}, []string{"uno.xlsx", "dos.xlsx"}); err != nil {
		t.Fatalf("writeZip: %v", err)
	}

	r, err := zip.OpenReader(dst)
	if err != nil {
		t.Fatalf("zip.OpenReader: %v", err)
	}
	defer r.Close()
	if len(r.File) != 2 {
		t.Fatalf("entries: got %d, want 2", len(r.File))
	}
	wantNames := []string{"uno.xlsx", "dos.xlsx"}
	wantContent := [][]byte{[]byte("contenido uno"), []byte("contenido dos")}
	for i, f := range r.File {
		if f.Name != wantNames[i] {
			t.Fatalf("entry %d: got %q, want %q (entries follow the input order)", i, f.Name, wantNames[i])
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open entry %s: %v", f.Name, err)
		}
		content, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatalf("read entry %s: %v", f.Name, err)
		}
		if !bytes.Equal(content, wantContent[i]) {
			t.Fatalf("entry %s: got %q, want %q", f.Name, content, wantContent[i])
		}
	}
}

// R8f / T11: a failing writeZip leaves no partial zip behind.
func TestWriteZip_RemovesDstOnError(t *testing.T) {
	dir := t.TempDir()
	first := filepath.Join(dir, "first.xlsx")
	if err := os.WriteFile(first, []byte("contenido uno"), 0o644); err != nil {
		t.Fatalf("write first: %v", err)
	}
	dst := filepath.Join(dir, "temp_custom_x.zip")
	missing := filepath.Join(dir, "no_existe.xlsx")
	if err := writeZip(dst, []string{first, missing}, []string{"uno.xlsx", "dos.xlsx"}); err == nil {
		t.Fatalf("writeZip with a missing source: got nil error, want error")
	}
	if _, err := os.Stat(dst); !os.IsNotExist(err) {
		t.Fatalf("zip after failed writeZip: stat err = %v, want not-exist (partial zip left in OUTPUT_DIR)", err)
	}
}

// ── single-course quarter export, quarters 2 and 3 ───────────────────────────

func TestProcessCourse_SingleTrimesterGoldenPerQuarter(t *testing.T) {
	names := templateSheetNames(t)
	if len(names) != 3 {
		t.Fatalf("template sheets: got %v, want 3 trimester sheets", names)
	}
	// Un mes por hoja, en orden cronologico: MAYO, AGOSTO y NOVIEMBRE.
	sheetMonths := []string{"MAYO", "AGOSTO", "NOVIEMBRE"}
	cases := []struct {
		name   string
		index  int
		golden string
	}{
		{name: "quarter 2", index: 1, golden: "testdata/single_trimester_golden_q2.txt"},
		{name: "quarter 3", index: 2, golden: "testdata/single_trimester_golden_q3.txt"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			days, _ := probeSheetMonth(t, names[tc.index], sheetMonths[tc.index], 5)
			cd := visibleCourseData(goldenCourseData(days), days[0])
			p, err := processCourse("plantilla_asistencia.xlsx", t.TempDir(), "goldenq", cd, names[tc.index], tc.index, days,
				[]Signer{{Name: "Juan Perez", Title: "Rector", Label: "RECTOR"}})
			if err != nil {
				t.Fatalf("processCourse: %v", err)
			}
			got := dumpWorkbook(t, p)
			if *updateGolden {
				if err := os.WriteFile(tc.golden, []byte(got), 0o644); err != nil {
					t.Fatalf("write golden: %v", err)
				}
				return
			}
			want, err := os.ReadFile(tc.golden)
			if err != nil {
				t.Fatalf("read golden (run with -update to generate it): %v", err)
			}
			if got != string(want) {
				t.Fatalf("the single-trimester output for %s changed:\n--- got ---\n%s\n--- want ---\n%s", tc.name, got, want)
			}
		})
	}
}

// ── multi-course quarter export ──────────────────────────────────────────────

var mergeRosters = [][]string{
	{"ANA", "BETO"},
	{"CARLA", "DIEGO"},
	{"ELENA", "FIDEL"},
}

var mergeSheetNames = []string{"CURSO A", "CURSO B", "CURSO C"}

var mergeSheetMonths = []string{"MAYO", "AGOSTO", "NOVIEMBRE"}

// buildMergeCourse writes one course into a fresh copy of the template for the
// given quarter and returns its path plus the dump of its single sheet.
func buildMergeCourse(t *testing.T, q, course int) (string, string) {
	t.Helper()
	names := templateSheetNames(t)
	days, _ := probeSheetMonth(t, names[q], mergeSheetMonths[q], 3)
	cd := courseData{
		id: course + 1, name: mergeSheetNames[course], fullName: "PRIMERO BS", section: "A", shift: "MAÑANA",
	}
	for i, student := range mergeRosters[course] {
		cd.roster = append(cd.roster, rosterStudent{enrollmentID: i + 1, studentName: student})
	}
	cd.records = []absenceRecord{
		{enrollmentID: 1, date: days[0], typ: "F", notes: "falta"},
		{enrollmentID: 2, date: days[1], typ: "AT", notes: "atraso"},
	}
	p, err := processCourse("plantilla_asistencia.xlsx", t.TempDir(), fmt.Sprintf("merge%d", course), cd,
		mergeSheetNames[course], q, days, []Signer{{Name: "Juan Perez", Title: "Rector", Label: "RECTOR"}})
	if err != nil {
		t.Fatalf("processCourse(course %d): %v", course, err)
	}
	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("open %s: %v", p, err)
	}
	defer f.Close()
	return p, dumpSheetCells(t, f, mergeSheetNames[course])
}

func TestMergeWorkbooks_QuarterSheets(t *testing.T) {
	if names := templateSheetNames(t); len(names) != 3 {
		t.Fatalf("template sheets: got %v, want 3 trimester sheets", names)
	}
	for _, q := range []int{0, 1, 2} {
		for _, courses := range []int{2, 3} {
			t.Run(fmt.Sprintf("quarter %d with %d courses", q+1, courses), func(t *testing.T) {
				paths := make([]string, courses)
				dumps := make([]string, courses)
				for c := 0; c < courses; c++ {
					paths[c], dumps[c] = buildMergeCourse(t, q, c)
				}

				if err := mergeWorkbooks(paths[0], paths[1:], mergeSheetNames[1:courses]); err != nil {
					t.Fatalf("mergeWorkbooks: %v", err)
				}
				if err := stripExternalLinks(paths[0]); err != nil {
					t.Fatalf("stripExternalLinks: %v", err)
				}

				f, err := excelize.OpenFile(paths[0])
				if err != nil {
					t.Fatalf("open merged %s: %v", paths[0], err)
				}
				defer f.Close()

				if got := f.GetSheetList(); !reflect.DeepEqual(got, mergeSheetNames[:courses]) {
					t.Fatalf("sheets: got %v, want %v (one sheet per course, in request order)", got, mergeSheetNames[:courses])
				}
				for c := 0; c < courses; c++ {
					sheet := mergeSheetNames[c]
					if got := dumpSheetCells(t, f, sheet); got != dumps[c] {
						t.Fatalf("sheet %s differs from its single-course export:\n--- got ---\n%s\n--- want ---\n%s", sheet, got, dumps[c])
					}
					rows, err := f.GetRows(sheet)
					if err != nil {
						t.Fatalf("GetRows(%s): %v", sheet, err)
					}
					if len(rows) == 0 {
						t.Fatalf("sheet %s reads 0 rows", sheet)
					}
					got := map[string]bool{}
					for row := rosterFirstRow; row <= rosterLastRow && row <= len(rows); row++ {
						cells := rows[row-1]
						if len(cells) > 1 && strings.TrimSpace(cells[1]) != "" {
							got[strings.TrimSpace(cells[1])] = true
						}
					}
					want := map[string]bool{}
					for _, student := range mergeRosters[c] {
						want[student] = true
					}
					if !reflect.DeepEqual(got, want) {
						t.Fatalf("sheet %s column B rows %d-%d: got %v, want %v (only its own course's students)", sheet, rosterFirstRow, rosterLastRow, got, want)
					}
				}
			})
		}
	}
}

func TestMergeWorkbooks_ExtraWithoutWorksheet(t *testing.T) {
	const q = 1
	base, _ := buildMergeCourse(t, q, 0)
	extra, _ := buildMergeCourse(t, q, 1)

	entries, err := readZipEntries(extra)
	if err != nil {
		t.Fatalf("readZipEntries(%s): %v", extra, err)
	}
	kept := make([]zipEntry, 0, len(entries))
	dropped := 0
	for _, e := range entries {
		if strings.HasPrefix(e.name, "xl/worksheets/sheet") && strings.HasSuffix(e.name, ".xml") {
			dropped++
			continue
		}
		kept = append(kept, e)
	}
	if dropped == 0 {
		t.Fatalf("%s has no xl/worksheets/sheet*.xml part to drop", extra)
	}
	if err := writeZipEntries(extra, kept); err != nil {
		t.Fatalf("writeZipEntries(%s): %v", extra, err)
	}

	before, err := os.ReadFile(base)
	if err != nil {
		t.Fatalf("read base: %v", err)
	}

	err = mergeWorkbooks(base, []string{extra}, []string{mergeSheetNames[1]})
	if err == nil {
		t.Fatalf("mergeWorkbooks with an extra without worksheet: got nil error, want an error naming %s", extra)
	}
	if !strings.Contains(err.Error(), extra) {
		t.Fatalf("error %q does not name the extra file %s", err, extra)
	}

	after, err := os.ReadFile(base)
	if err != nil {
		t.Fatalf("read base after merge: %v", err)
	}
	if !bytes.Equal(before, after) {
		t.Fatalf("the base workbook was modified by a rejected merge")
	}
	f, err := excelize.OpenFile(base)
	if err != nil {
		t.Fatalf("open base after rejected merge: %v", err)
	}
	defer f.Close()
	if got := f.GetSheetList(); !reflect.DeepEqual(got, mergeSheetNames[:1]) {
		t.Fatalf("base sheets after rejected merge: got %v, want %v", got, mergeSheetNames[:1])
	}
}

// ── export never goes out incomplete: roster capacity, truncated reads ───────

func TestRosterCapacityError(t *testing.T) {
	cases := []struct {
		name    string
		visible int
		wantErr string
	}{
		{name: "no students", visible: 0},
		{name: "one student", visible: 1},
		{name: "exactly the template rows", visible: 30},
		{name: "one over the template rows", visible: 31, wantErr: "El curso 10MO A tiene 31 estudiantes visibles; el máximo es 30"},
		{name: "far over the template rows", visible: 45, wantErr: "El curso 10MO A tiene 45 estudiantes visibles; el máximo es 30"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := rosterCapacityError("10MO A", tc.visible)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("expected error %q, got nil", tc.wantErr)
			}
			if err.Error() != tc.wantErr {
				t.Fatalf("error: got %q, want %q", err.Error(), tc.wantErr)
			}
		})
	}
}

// fakeRows delivers one row and then ends the read: readErr nil is a complete
// read, readErr non-nil is a result set cut after that row.
type fakeRows struct {
	row       []any
	readErr   error
	delivered bool
}

func (f *fakeRows) Close()                                       {}
func (f *fakeRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (f *fakeRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (f *fakeRows) Values() ([]any, error)                       { return f.row, nil }
func (f *fakeRows) RawValues() [][]byte                          { return nil }
func (f *fakeRows) Conn() *pgx.Conn                              { return nil }

func (f *fakeRows) Next() bool {
	if f.delivered {
		return false
	}
	f.delivered = true
	return true
}

func (f *fakeRows) Err() error {
	if !f.delivered {
		return nil
	}
	return f.readErr
}

func (f *fakeRows) Scan(dest ...any) error {
	if len(dest) != len(f.row) {
		return fmt.Errorf("fakeRows: Scan got %d dest, want %d", len(dest), len(f.row))
	}
	for i, d := range dest {
		reflect.ValueOf(d).Elem().Set(reflect.ValueOf(f.row[i]))
	}
	return nil
}

func TestScanAbsenceRows(t *testing.T) {
	day := time.Date(2026, 9, 15, 0, 0, 0, 0, time.UTC)
	withdrawalDate := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	reason := "consulta médica"
	row := []any{7, day, "F", "nota", true, &reason, &withdrawalDate, &withdrawalDate}

	t.Run("a complete read returns the row", func(t *testing.T) {
		records, err := scanAbsenceRows(&fakeRows{row: row})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(records) != 1 {
			t.Fatalf("records: got %d, want 1", len(records))
		}
		rec := records[0]
		if rec.enrollmentID != 7 || !rec.date.Equal(day) || rec.typ != "F" || rec.notes != "nota" || !rec.justified {
			t.Fatalf("record: got %+v", rec)
		}
		if rec.justificationReason == nil || *rec.justificationReason != reason {
			t.Fatalf("justification reason: got %v, want %q", rec.justificationReason, reason)
		}
		if rec.withdrawal == nil || !rec.withdrawal.date.Equal(withdrawalDate) || rec.withdrawal.lastVisibleDay == nil || !rec.withdrawal.lastVisibleDay.Equal(withdrawalDate) {
			t.Fatalf("withdrawal: got %+v", rec.withdrawal)
		}
	})

	t.Run("a read cut after the row fails and returns nothing", func(t *testing.T) {
		readErr := errors.New("connection reset mid-result")
		records, err := scanAbsenceRows(&fakeRows{row: row, readErr: readErr})
		if !errors.Is(err, readErr) {
			t.Fatalf("error: got %v, want %v", err, readErr)
		}
		if records != nil {
			t.Fatalf("a truncated read must return no records, got %d", len(records))
		}
	})
}

func TestScanRosterRows(t *testing.T) {
	withdrawalDate := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	row := []any{7, "ANA", &withdrawalDate, &withdrawalDate}

	t.Run("a complete read returns the row", func(t *testing.T) {
		roster, err := scanRosterRows(&fakeRows{row: row})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(roster) != 1 {
			t.Fatalf("roster: got %d, want 1", len(roster))
		}
		if roster[0].enrollmentID != 7 || roster[0].studentName != "ANA" {
			t.Fatalf("student: got %+v", roster[0])
		}
		if roster[0].withdrawal == nil || !roster[0].withdrawal.date.Equal(withdrawalDate) {
			t.Fatalf("withdrawal: got %+v", roster[0].withdrawal)
		}
	})

	t.Run("a read cut after the row fails and returns nothing", func(t *testing.T) {
		readErr := errors.New("connection reset mid-result")
		roster, err := scanRosterRows(&fakeRows{row: row, readErr: readErr})
		if !errors.Is(err, readErr) {
			t.Fatalf("error: got %v, want %v", err, readErr)
		}
		if roster != nil {
			t.Fatalf("a truncated read must return no students, got %d", len(roster))
		}
	})
}
