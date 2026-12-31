package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/xuri/excelize/v2"
)

var monthNames = []string{
	"ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
	"JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
}

const (
	rosterFirstRow = 11
	rosterLastRow  = 40
)

// withdrawal es el retiro activo de una matrícula: la fecha del retiro y el
// último día en el que el estudiante todavía cuenta en el registro.
// lastVisibleDay nil significa retiro de todo el año: el estudiante no se
// muestra nunca.
type withdrawal struct {
	date           time.Time
	lastVisibleDay *time.Time
}

// visibleOn indica si el día d cae en el último día visible del retiro.
func (r *withdrawal) visibleOn(d time.Time) bool {
	return r.lastVisibleDay != nil && !d.After(*r.lastVisibleDay)
}

type absenceRecord struct {
	// enrollmentID identifica la matrícula del estudiante: es lo que une la
	// falta con su fila de la nómina.
	enrollmentID        int
	date                time.Time
	typ                 string
	notes               string
	justified           bool
	justificationReason *string
	withdrawal          *withdrawal // nil si la matrícula no tiene retiro activo
}

type rosterStudent struct {
	// enrollmentID identifica la matrícula del estudiante en el curso.
	enrollmentID int
	studentName  string
	// Número de lista: la posición del estudiante entre los que el export
	// muestra, contada desde 1. No viene de la base: lo calcula la nómina
	// visible.
	rosterNumber *int
	withdrawal   *withdrawal // nil si la matrícula no tiene retiro activo
}

// rosterRow es una fila de la nómina con todo lo que hay que escribir en el
// Excel: la fila que ocupa, el estudiante (número de lista, nombre y retiro)
// y las faltas que le corresponden.
type rosterRow struct {
	row     int
	student rosterStudent
	records []absenceRecord
}

type courseData struct {
	id       int
	name     string
	fullName string
	section  string
	shift    string
	roster   []rosterStudent
	records  []absenceRecord
}

// ── template helpers ──────────────────────────────────────────────────────────

func isMonth(s string) bool {
	for _, m := range monthNames {
		if m == s {
			return true
		}
	}
	return false
}

func getColumnMap(f *excelize.File, sheet string) (map[string]map[int]int, error) {
	dim, err := f.GetSheetDimension(sheet)
	if err != nil {
		return nil, err
	}
	parts := strings.Split(dim, ":")
	endRef := parts[len(parts)-1]
	maxCol, _, err := excelize.CellNameToCoordinates(endRef)
	if err != nil {
		return nil, err
	}
	colMap := map[string]map[int]int{}
	currentMonth := ""
	for c := 1; c <= maxCol; c++ {
		cellRow7, _ := excelize.CoordinatesToCellName(c, 7)
		cellRow10, _ := excelize.CoordinatesToCellName(c, 10)
		v7, _ := f.GetCellValue(sheet, cellRow7)
		v10, _ := f.GetCellValue(sheet, cellRow10)
		v7Up := strings.ToUpper(strings.TrimSpace(v7))
		if v7Up != "" && isMonth(v7Up) && v7Up != currentMonth {
			currentMonth = v7Up
			colMap[currentMonth] = map[int]int{}
		}
		if currentMonth != "" {
			if v10Num, err := strconv.ParseFloat(strings.TrimSpace(v10), 64); err == nil {
				day := int(v10Num)
				if _, exists := colMap[currentMonth][day]; !exists {
					colMap[currentMonth][day] = c
				}
			}
		}
	}
	return colMap, nil
}

// buildRosterRows arma las filas de la nómina: una por cada estudiante
// visible, en el orden en que se muestran, con las faltas agrupadas por id de
// matrícula. Las faltas de una matrícula que no está en la nómina se
// descartan.
func buildRosterRows(roster []rosterStudent, records []absenceRecord) []rosterRow {
	byEnrollment := make(map[int][]absenceRecord, len(records))
	for _, rec := range records {
		byEnrollment[rec.enrollmentID] = append(byEnrollment[rec.enrollmentID], rec)
	}
	rows := make([]rosterRow, 0, len(roster))
	for idx, student := range roster {
		row := rosterFirstRow + idx
		if row > rosterLastRow {
			break
		}
		rows = append(rows, rosterRow{
			row:     row,
			student: student,
			records: byEnrollment[student.enrollmentID],
		})
	}
	return rows
}

// rosterCapacityError devuelve el cuerpo 422 cuando la nómina visible de un
// curso no cabe en las filas de la plantilla: buildRosterRows descartaría en
// silencio a los estudiantes que sobran.
func rosterCapacityError(courseName string, visible int) error {
	capacity := rosterLastRow - rosterFirstRow + 1
	if visible <= capacity {
		return nil
	}
	return fmt.Errorf("El curso %s tiene %d estudiantes visibles; el máximo es %d", courseName, visible, capacity)
}

// writeRoster escribe la nómina: cada estudiante visible ocupa su fila, con su
// número de lista y su nombre —con la marca del retiro cuando corresponde—.
func writeRoster(f *excelize.File, sheet string, rows []rosterRow) error {
	for _, r := range rows {
		if r.student.rosterNumber != nil {
			cellA, _ := excelize.CoordinatesToCellName(1, r.row)
			if err := f.SetCellValue(sheet, cellA, *r.student.rosterNumber); err != nil {
				return err
			}
		}
		cellB, _ := excelize.CoordinatesToCellName(2, r.row)
		if err := f.SetCellValue(sheet, cellB, nameWithWithdrawalMark(r.student)); err != nil {
			return err
		}
	}
	return nil
}

// visibleCourseData deja el curso con lo que el export muestra para un periodo
// que empieza en from: la nómina con los estudiantes que todavía cuentan ese
// día (desde <= último día visible del retiro) y las ausencias fechadas
// dentro de la ventana de cada retiro.
// La nómina llega ordenada por nombre —el orden lo pone la collation de la
// base— y sale numerada de forma consecutiva: el número de lista es la
// posición del estudiante entre los que el export muestra, así que un
// estudiante que no se muestra no ocupa número.
// Devuelve una copia: no muta los slices de la entrada.
func visibleCourseData(cd courseData, from time.Time) courseData {
	filtered := cd

	var roster []rosterStudent
	for _, student := range cd.roster {
		if student.withdrawal == nil || student.withdrawal.visibleOn(from) {
			roster = append(roster, student)
		}
	}
	for i := range roster {
		number := i + 1
		roster[i].rosterNumber = &number
	}
	filtered.roster = roster

	var records []absenceRecord
	for _, rec := range cd.records {
		if rec.withdrawal == nil || rec.withdrawal.visibleOn(rec.date) {
			records = append(records, rec)
		}
	}
	filtered.records = records

	return filtered
}

// nameWithWithdrawalMark devuelve el texto de la celda del nombre: el nombre tal
// cual, o el nombre con la marca del retiro y su fecha.
func nameWithWithdrawalMark(student rosterStudent) string {
	if student.withdrawal == nil {
		return student.studentName
	}
	return fmt.Sprintf("%s (RETIRADO %s)", student.studentName, student.withdrawal.date.Format("02/01/2006"))
}

var ordinalWords = map[string]string{
	"1": "PRIMERO", "2": "SEGUNDO", "3": "TERCERO", "4": "CUARTO", "5": "QUINTO",
	"6": "SEXTO", "7": "SÉPTIMO", "8": "OCTAVO", "9": "NOVENO", "10": "DÉCIMO",
}
var reGradeOrdinal = regexp.MustCompile(`^(\d{1,2})(?:ERO|ER|DO|RO|TO|MO|VO|NO|MA)\b`)

// gradeFromAbbreviation infers the grade word from a leading numeral-ordinal
// abbreviation in the course's abbreviated name (e.g. "10MO F BS" -> "DÉCIMO F BS").
// Used only as a fallback for courses without a structured full_name yet.
func gradeFromAbbreviation(courseName string) string {
	upper := strings.ToUpper(strings.TrimSpace(courseName))
	loc := reGradeOrdinal.FindStringSubmatchIndex(upper)
	if loc == nil {
		return upper
	}
	word, ok := ordinalWords[upper[loc[2]:loc[3]]]
	if !ok {
		return upper
	}
	return word + upper[loc[1]:]
}

// insertSection inserts the section (quoted, uppercase) right after the
// first word of the grade text, e.g. "DÉCIMO BS" + "A" -> `DÉCIMO "A" BS`.
func insertSection(grade, section string) string {
	section = strings.ToUpper(strings.TrimSpace(section))
	if section == "" {
		return grade
	}
	parts := strings.SplitN(grade, " ", 2)
	if len(parts) == 2 {
		return parts[0] + ` "` + section + `" ` + parts[1]
	}
	return grade + ` "` + section + `"`
}

// gradeDisplay prefers the structured full_name (with the section inserted after
// the first word); falls back to inferring the grade word from the
// abbreviated name for courses not yet migrated — that fallback already
// carries the section embedded (e.g. "10MO F BS"), so it isn't added again.
func gradeDisplay(cd courseData) string {
	if fn := strings.ToUpper(strings.TrimSpace(cd.fullName)); fn != "" {
		return insertSection(fn, cd.section)
	}
	return gradeFromAbbreviation(cd.name)
}

// writeGradeAndShift writes the course's grade (C9) and shift (B9) values.
func writeGradeAndShift(f *excelize.File, sheet string, cd courseData) error {
	if err := f.SetCellValue(sheet, "C9", gradeDisplay(cd)); err != nil {
		return err
	}
	if err := f.SetCellValue(sheet, "B9", strings.ToUpper(strings.TrimSpace(cd.shift))); err != nil {
		return err
	}
	return nil
}

func businessDays(from, to time.Time) []time.Time {
	var days []time.Time
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		if d.Weekday() != time.Saturday && d.Weekday() != time.Sunday {
			days = append(days, d)
		}
	}
	return days
}

var nonAlnum = regexp.MustCompile(`[^A-Za-z0-9_]`)

func sanitizeFilename(s string) string {
	return nonAlnum.ReplaceAllString(s, "_")
}

func copyFile(src, dst string) (err error) {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := out.Close(); cerr != nil && err == nil {
			err = cerr
		}
		if err != nil {
			os.Remove(dst)
		}
	}()
	_, err = io.Copy(out, in)
	return err
}

func parseCourseIDs(q map[string][]string) ([]int, error) {
	if vals, ok := q["course_ids"]; ok && len(vals) > 0 && vals[0] != "" {
		parts := strings.Split(vals[0], ",")
		ids := make([]int, 0, len(parts))
		for _, p := range parts {
			id, err := strconv.Atoi(strings.TrimSpace(p))
			if err != nil {
				return nil, fmt.Errorf("invalid course id: %s", p)
			}
			ids = append(ids, id)
		}
		if len(ids) == 0 {
			return nil, fmt.Errorf("course_ids is empty")
		}
		return ids, nil
	}
	if vals, ok := q["course_id"]; ok && len(vals) > 0 && vals[0] != "" {
		id, err := strconv.Atoi(strings.TrimSpace(vals[0]))
		if err != nil {
			return nil, fmt.Errorf("invalid course_id: %s", vals[0])
		}
		return []int{id}, nil
	}
	return nil, fmt.Errorf("course_ids or course_id required")
}

func truncateSheetName(name string) string {
	runes := []rune(name)
	if len(runes) > 31 {
		return string(runes[:31])
	}
	return name
}

// ── ZIP utilities ─────────────────────────────────────────────────────────────

type zipEntry struct {
	name    string
	content []byte
}

func readZipEntries(path string) ([]zipEntry, error) {
	r, err := zip.OpenReader(path)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	var entries []zipEntry
	for _, f := range r.File {
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return nil, err
		}
		entries = append(entries, zipEntry{f.Name, data})
	}
	return entries, nil
}

func writeZipEntries(path string, entries []zipEntry) error {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, e := range entries {
		fw, err := w.Create(e.name)
		if err != nil {
			return err
		}
		if _, err := fw.Write(e.content); err != nil {
			return err
		}
	}
	if err := w.Close(); err != nil {
		return err
	}
	return os.WriteFile(path, buf.Bytes(), 0644)
}

// ── shared-string merge ───────────────────────────────────────────────────────

var (
	reSI              = regexp.MustCompile(`(?s)<si>.*?</si>`)
	reSSTOpen         = regexp.MustCompile(`<sst\b[^>]*>`)
	reCountAttr       = regexp.MustCompile(`\bcount="[^"]*"`)
	reUniqueCountAttr = regexp.MustCompile(`\buniqueCount="[^"]*"`)
	reSSCellRef       = regexp.MustCompile(`(?s)(<c\b[^>]*\bt="s"[^>]*>.*?<v>)(\d+)(</v>)`)
	reRIdNum          = regexp.MustCompile(`\bId="rId(\d+)"`)
	reSheetIdNum      = regexp.MustCompile(`\bsheetId="(\d+)"`)
)

// mergeSharedStrings merges extra's <si> entries into base.
// Returns the merged XML and a map from extra-index → merged-index.
func mergeSharedStrings(baseXML, extraXML []byte) ([]byte, map[int]int) {
	baseSIs := reSI.FindAll(baseXML, -1)
	extraSIs := reSI.FindAll(extraXML, -1)

	baseIndex := make(map[string]int, len(baseSIs))
	for i, si := range baseSIs {
		baseIndex[string(bytes.TrimSpace(si))] = i
	}

	remapping := make(map[int]int, len(extraSIs))
	var newSIs [][]byte
	for i, si := range extraSIs {
		key := string(bytes.TrimSpace(si))
		if idx, found := baseIndex[key]; found {
			remapping[i] = idx
		} else {
			newIdx := len(baseSIs) + len(newSIs)
			baseIndex[key] = newIdx
			remapping[i] = newIdx
			newSIs = append(newSIs, si)
		}
	}

	allSIs := append(baseSIs, newSIs...)
	total := len(allSIs)

	headerLoc := reSSTOpen.FindIndex(baseXML)
	if headerLoc == nil {
		return baseXML, remapping
	}
	prefix := baseXML[:headerLoc[0]]
	header := string(baseXML[headerLoc[0]:headerLoc[1]])
	header = reCountAttr.ReplaceAllString(header, fmt.Sprintf(`count="%d"`, total))
	header = reUniqueCountAttr.ReplaceAllString(header, fmt.Sprintf(`uniqueCount="%d"`, total))

	var sb strings.Builder
	sb.Write(prefix)
	sb.WriteString(header)
	for _, si := range allSIs {
		sb.Write(si)
	}
	sb.WriteString("</sst>")
	return []byte(sb.String()), remapping
}

// remapSharedStringRefs rewrites <v>N</v> inside t="s" cells using the given mapping.
func remapSharedStringRefs(sheetXML []byte, remapping map[int]int) []byte {
	return reSSCellRef.ReplaceAllFunc(sheetXML, func(m []byte) []byte {
		sub := reSSCellRef.FindSubmatch(m)
		if len(sub) < 4 {
			return m
		}
		srcIdx, err := strconv.Atoi(string(sub[2]))
		if err != nil {
			return m
		}
		baseIdx, ok := remapping[srcIdx]
		if !ok {
			return m
		}
		return append(append(append([]byte{}, sub[1]...), []byte(strconv.Itoa(baseIdx))...), sub[3]...)
	})
}

func maxIntInRegex(re *regexp.Regexp, data []byte) int {
	max := 0
	for _, m := range re.FindAllSubmatch(data, -1) {
		if n, err := strconv.Atoi(string(m[1])); err == nil && n > max {
			max = n
		}
	}
	return max
}

func xmlEscAttr(s string) string {
	s = strings.ReplaceAll(s, "&", "&amp;")
	s = strings.ReplaceAll(s, `"`, "&quot;")
	s = strings.ReplaceAll(s, "<", "&lt;")
	s = strings.ReplaceAll(s, ">", "&gt;")
	return s
}

// ── mergeWorkbooks ────────────────────────────────────────────────────────────

var (
	reSheetElem  = regexp.MustCompile(`<sheet\b[^>]*>`)
	reRelElem    = regexp.MustCompile(`(?s)<Relationship\b[^>]*>`)
	reAttrRelID  = regexp.MustCompile(`\sr:id="([^"]*)"`)
	reAttrID     = regexp.MustCompile(`\sId="([^"]*)"`)
	reAttrType   = regexp.MustCompile(`\sType="([^"]*)"`)
	reAttrTarget = regexp.MustCompile(`\sTarget="([^"]*)"`)
)

func attrValue(re *regexp.Regexp, elem []byte) string {
	if m := re.FindSubmatch(elem); m != nil {
		return string(m[1])
	}
	return ""
}

// resolvePart turns a relationship target into a zip entry name, relative to
// the directory of the part that declares it.
func resolvePart(fromDir, target string) string {
	if strings.HasPrefix(target, "/") {
		return strings.TrimPrefix(path.Clean(target), "/")
	}
	return path.Clean(path.Join(fromDir, target))
}

// extraWorksheetPart returns the zip path of the worksheet that the extra
// lists first in xl/workbook.xml, resolved through xl/_rels/workbook.xml.rels,
// plus the path of the rels part of that worksheet. ok is false when the extra
// has no worksheet relationship or its target part is missing or empty.
func extraWorksheetPart(extra map[string][]byte) (sheetPart, relsPart string, ok bool) {
	wb := extra["xl/workbook.xml"]
	rels := extra["xl/_rels/workbook.xml.rels"]
	if wb == nil || rels == nil {
		return "", "", false
	}
	sheetElem := reSheetElem.Find(wb)
	if sheetElem == nil {
		return "", "", false
	}
	rID := attrValue(reAttrRelID, sheetElem)
	if rID == "" {
		return "", "", false
	}
	target := ""
	for _, elem := range reRelElem.FindAll(rels, -1) {
		if attrValue(reAttrID, elem) != rID || !strings.HasSuffix(attrValue(reAttrType, elem), "/worksheet") {
			continue
		}
		target = attrValue(reAttrTarget, elem)
		break
	}
	if target == "" {
		return "", "", false
	}
	sheetPart = resolvePart("xl", target)
	if len(extra[sheetPart]) == 0 {
		return "", "", false
	}
	relsPart = path.Join(path.Dir(sheetPart), "_rels", path.Base(sheetPart)+".rels")
	return sheetPart, relsPart, true
}

// nextFreePartNumber returns the smallest n >= 1 whose formatted part name is
// not taken yet.
func nextFreePartNumber(exists func(string) bool, pattern string) int {
	for n := 1; ; n++ {
		if !exists(fmt.Sprintf(pattern, n)) {
			return n
		}
	}
}

// mergeWorkbooks inserts each extra single-sheet xlsx into basePath as additional sheets.
func mergeWorkbooks(basePath string, extraPaths []string, extraSheetNames []string) error {
	entries, err := readZipEntries(basePath)
	if err != nil {
		return fmt.Errorf("mergeWorkbooks: read base: %w", err)
	}

	// Build index for fast lookup / in-place update
	idx := make(map[string]int, len(entries))
	for i, e := range entries {
		idx[e.name] = i
	}
	get := func(name string) []byte {
		if i, ok := idx[name]; ok {
			return entries[i].content
		}
		return nil
	}
	set := func(name string, content []byte) {
		if i, ok := idx[name]; ok {
			entries[i].content = content
		} else {
			entries = append(entries, zipEntry{name, content})
			idx[name] = len(entries) - 1
		}
	}

	exists := func(name string) bool {
		_, ok := idx[name]
		return ok
	}

	// Every extra is validated before anything is written, so a rejected extra
	// leaves the base workbook untouched even when it is not the first one.
	type extraWorkbook struct {
		entries   map[string][]byte
		sheetPart string
		relsPart  string
	}
	extras := make([]extraWorkbook, 0, len(extraPaths))
	for _, extraPath := range extraPaths {
		extraEntries, err := readZipEntries(extraPath)
		if err != nil {
			return fmt.Errorf("mergeWorkbooks: read extra %s: %w", extraPath, err)
		}
		extra := make(map[string][]byte, len(extraEntries))
		for _, e := range extraEntries {
			extra[e.name] = e.content
		}
		sheetPart, relsPart, ok := extraWorksheetPart(extra)
		if !ok {
			return fmt.Errorf("mergeWorkbooks: extra %s has no worksheet", extraPath)
		}
		extras = append(extras, extraWorkbook{entries: extra, sheetPart: sheetPart, relsPart: relsPart})
	}

	for i, x := range extras {
		extra := x.entries
		sheetNum := nextFreePartNumber(exists, "xl/worksheets/sheet%d.xml")

		// Merge shared strings and build index remapping
		var remapping map[int]int
		if baseSST := get("xl/sharedStrings.xml"); baseSST != nil {
			if extraSST := extra["xl/sharedStrings.xml"]; extraSST != nil {
				merged, remap := mergeSharedStrings(baseSST, extraSST)
				set("xl/sharedStrings.xml", merged)
				remapping = remap
			}
		}

		// Add sheet XML (with remapped shared-string refs)
		newSheetFile := fmt.Sprintf("xl/worksheets/sheet%d.xml", sheetNum)
		sheetXML := extra[x.sheetPart]
		if remapping != nil {
			sheetXML = remapSharedStringRefs(sheetXML, remapping)
		}
		set(newSheetFile, sheetXML)

		// Copy sheet rels, giving the comments and VML drawing of the extra their
		// own free part names in the base; the other targets keep pointing at the
		// base parts of the same name.
		if sheetRels := extra[x.relsPart]; sheetRels != nil {
			sheetDir := path.Dir(x.sheetPart)
			newTargets := map[string]string{}
			for _, elem := range reRelElem.FindAll(sheetRels, -1) {
				relType := attrValue(reAttrType, elem)
				var pattern string
				switch {
				case strings.HasSuffix(relType, "/comments"):
					pattern = "xl/comments%d.xml"
				case strings.HasSuffix(relType, "/vmlDrawing"):
					pattern = "xl/drawings/vmlDrawing%d.vml"
				default:
					continue
				}
				target := attrValue(reAttrTarget, elem)
				if _, done := newTargets[target]; done {
					continue
				}
				oldPart := resolvePart(sheetDir, target)
				if len(extra[oldPart]) == 0 {
					continue
				}
				newPart := fmt.Sprintf(pattern, nextFreePartNumber(exists, pattern))
				set(newPart, extra[oldPart])
				newTargets[target] = path.Join(path.Dir(target), path.Base(newPart))
				if strings.HasSuffix(relType, "/comments") {
					ct := get("[Content_Types].xml")
					override := fmt.Sprintf(`<Override PartName="/%s" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>`, newPart)
					ct = bytes.Replace(ct, []byte("</Types>"), []byte(override+"</Types>"), 1)
					set("[Content_Types].xml", ct)
				}
			}
			sheetRels = reRelElem.ReplaceAllFunc(sheetRels, func(elem []byte) []byte {
				newTarget, ok := newTargets[attrValue(reAttrTarget, elem)]
				if !ok {
					return elem
				}
				return reAttrTarget.ReplaceAll(elem, []byte(` Target="`+newTarget+`"`))
			})
			set(fmt.Sprintf("xl/worksheets/_rels/sheet%d.xml.rels", sheetNum), sheetRels)
		}

		// [Content_Types].xml — add Override for new sheet
		ct := get("[Content_Types].xml")
		ct = bytes.Replace(ct, []byte("</Types>"),
			[]byte(fmt.Sprintf(`<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`, sheetNum)+"</Types>"), 1)
		set("[Content_Types].xml", ct)

		// xl/_rels/workbook.xml.rels — add worksheet relationship
		rels := get("xl/_rels/workbook.xml.rels")
		nextRId := maxIntInRegex(reRIdNum, rels) + 1
		rId := fmt.Sprintf("rId%d", nextRId)
		rel := fmt.Sprintf(`<Relationship Id="%s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>`, rId, sheetNum)
		rels = bytes.Replace(rels, []byte("</Relationships>"), []byte(rel+"</Relationships>"), 1)
		set("xl/_rels/workbook.xml.rels", rels)

		// xl/workbook.xml — add <sheet> entry
		wb := get("xl/workbook.xml")
		nextSheetId := maxIntInRegex(reSheetIdNum, wb) + 1
		sheetEntry := fmt.Sprintf(`<sheet name="%s" sheetId="%d" r:id="%s"/>`, xmlEscAttr(extraSheetNames[i]), nextSheetId, rId)
		wb = bytes.Replace(wb, []byte("</sheets>"), []byte(sheetEntry+"</sheets>"), 1)
		set("xl/workbook.xml", wb)
	}

	return writeZipEntries(basePath, entries)
}

// ── stripExternalLinks ────────────────────────────────────────────────────────

var (
	reExtLinkRel = regexp.MustCompile(`(?s)<Relationship\b[^>]*externalLink[^>]*/>\s*`)
	reExtRefs    = regexp.MustCompile(`(?s)<externalReferences\b[^>]*>.*?</externalReferences>\s*`)
	reExtCT      = regexp.MustCompile(`(?s)<Override\b[^>]*externalLink[^>]*/>\s*`)
)

// stripExternalLinks removes xl/externalLinks/* and all references to them so
// that FullCalcOnLoad does not trigger the "unable to refresh" dialog.
func stripExternalLinks(zipPath string) error {
	entries, err := readZipEntries(zipPath)
	if err != nil {
		return err
	}
	cleaned := entries[:0]
	for _, e := range entries {
		if strings.HasPrefix(e.name, "xl/externalLinks") {
			continue
		}
		switch e.name {
		case "xl/_rels/workbook.xml.rels":
			e.content = reExtLinkRel.ReplaceAll(e.content, nil)
		case "xl/workbook.xml":
			e.content = reExtRefs.ReplaceAll(e.content, nil)
		case "[Content_Types].xml":
			e.content = reExtCT.ReplaceAll(e.content, nil)
		}
		cleaned = append(cleaned, e)
	}
	return writeZipEntries(zipPath, cleaned)
}

// ── dedupeCommentShapeIDs ─────────────────────────────────────────────────────

// reVMLShapeID matches the id attribute of <v:shape> elements in a VML drawing
// part. The _x0000_s prefix is specific to <v:shape>; the sheet's single,
// shared <v:shapetype id="_x0000_t202"> uses a different prefix (_x0000_t) and
// must not be renumbered.
var reVMLShapeID = regexp.MustCompile(`id="_x0000_s\d+"`)

// dedupeCommentShapeIDs rewrites the id attribute of every <v:shape> found in
// zipPath's xl/drawings/vmlDrawing*.vml parts so each comment shape on a given
// sheet gets a unique, sequential id starting at 1025 (matching the id Excel
// itself uses for the first manually-added comment on a sheet). excelize's
// AddComment hardcodes id="_x0000_s1025" for every shape it appends (see
// addDrawingVML in the vendored excelize v2.10.1's vml.go), so any sheet with
// 2+ comments ends up with duplicate ids, which real Excel's VML/legacy-drawing
// object model does not tolerate (R4). No-ops (returns nil without rewriting
// the zip) if the file has no vmlDrawing part, i.e. the course had zero
// comments.
func dedupeCommentShapeIDs(zipPath string) error {
	entries, err := readZipEntries(zipPath)
	if err != nil {
		return err
	}
	changed := false
	for i, e := range entries {
		if !strings.HasPrefix(e.name, "xl/drawings/vmlDrawing") || !strings.HasSuffix(e.name, ".vml") {
			continue
		}
		next := 1025
		entries[i].content = reVMLShapeID.ReplaceAllFunc(e.content, func([]byte) []byte {
			id := fmt.Sprintf(`id="_x0000_s%d"`, next)
			next++
			return []byte(id)
		})
		changed = true
	}
	if !changed {
		return nil
	}
	return writeZipEntries(zipPath, entries)
}

// ── commentBoxSize ────────────────────────────────────────────────────────────

const (
	commentMinWidth  uint = 140 // matches excelize's own unset-Comment default (prepareFormCtrlOptions) — a short note's box is unchanged from today
	commentMaxWidth  uint = 220
	commentMinHeight uint = 60  // matches excelize's own unset-Comment default
	commentMaxHeight uint = 300 // still manually resizable past this in Excel; just caps runaway auto-sizing

	commentWrapCharsPerLine = 28 // approx chars per line at commentMaxWidth in the default VML comment font
	commentLineHeightPx     = 16 // approx px per wrapped line at the default font size
)

// commentBoxSize computes a VML comment box Width/Height (pixels) from the
// comment's combined "Nota: .../Justificación: ..." text, so short notes
// stay compact and long notes get a taller box without manual resizing in
// Excel (R1-R5). Width and Height are each clamped to
// [commentMin*, commentMax*] regardless of text length.
func commentBoxSize(text string) (width, height uint) {
	lines := strings.Split(text, "\n")
	maxLineLen := 0
	wrappedLines := 0
	for _, line := range lines {
		n := utf8.RuneCountInString(line)
		if n > maxLineLen {
			maxLineLen = n
		}
		w := n / commentWrapCharsPerLine
		if n%commentWrapCharsPerLine != 0 || n == 0 {
			w++
		}
		wrappedLines += w
	}
	width = commentMinWidth
	if maxLineLen > commentWrapCharsPerLine {
		width = commentMaxWidth
	}
	height = commentMinHeight
	if wrappedLines > 1 {
		height += uint(wrappedLines-1) * commentLineHeightPx
	}
	if height > commentMaxHeight {
		height = commentMaxHeight
	}
	return width, height
}

// diagonalNoteBorder marks an F/AT/J cell that has an attached note: a thin
// double diagonal line rising from the bottom-left to the top-right corner
// (excelize's diagonalUp), appended to the cell's existing border list.
// Excel's own comment-triangle indicator is a fixed red triangle, not
// configurable via OOXML/excelize, and disappears against styleF's red fill
// — this is the visible "this cell has a note" signal instead (R7). A
// marker character in the cell's text value was explicitly rejected:
// COUNTIF-based totals elsewhere in the template depend on the cell holding
// exactly "F"/"AT"/"J" (R9).
var diagonalNoteBorder = excelize.Border{Type: "diagonalUp", Style: 6, Color: "000000"}

// appendDiagonalBorder returns a new slice with diagonalNoteBorder appended
// to base, without mutating base's backing array. base (templateBorder) is
// reused across every style NewStyle call in processCourse; appending to it
// in place via append(base, ...) would risk a shared-backing-array aliasing
// bug the moment base has spare capacity.
func appendDiagonalBorder(base []excelize.Border) []excelize.Border {
	out := make([]excelize.Border, len(base)+1)
	copy(out, base)
	out[len(base)] = diagonalNoteBorder
	return out
}

// ── processCourse ─────────────────────────────────────────────────────────────

const trimesterSheetCount = 3

// trimesterOrdinalNames bridges the backend's Quarter.name vocabulary
// ("Primer Trimestre", "Segundo Trimestre", "Tercer Trimestre") to the
// template's sheet-position vocabulary — the two never share a common
// substring, so an explicit ordinal-word mapping is required.
var trimesterOrdinalNames = map[string]int{
	"PRIMER": 0, "PRIMERO": 0,
	"SEGUNDO": 1,
	"TERCER":  2, "TERCERO": 2,
}

// resolveTrimesterSheetIndex resolves quarter_sequence/quarter_name (raw query
// string values, "" when absent) into a 0-based position in the template's
// GetSheetList() document order. quarter_sequence always wins when both are
// supplied (R2).
func resolveTrimesterSheetIndex(quarterSequenceRaw, quarterNameRaw string) (int, error) {
	if quarterSequenceRaw != "" {
		n, err := strconv.Atoi(strings.TrimSpace(quarterSequenceRaw))
		if err != nil {
			return 0, fmt.Errorf("quarter_sequence inválido: %s", quarterSequenceRaw)
		}
		if n < 1 || n > trimesterSheetCount {
			return 0, fmt.Errorf("quarter_sequence debe estar entre 1 y %d", trimesterSheetCount)
		}
		return n - 1, nil
	}
	if quarterNameRaw != "" {
		first := strings.ToUpper(strings.TrimSpace(quarterNameRaw))
		if idx := strings.IndexAny(first, " \t"); idx >= 0 {
			first = first[:idx]
		}
		if pos, ok := trimesterOrdinalNames[first]; ok {
			return pos, nil
		}
		return 0, fmt.Errorf("quarter_name no reconocido: %s", quarterNameRaw)
	}
	return 0, nil
}

// selectAndKeepSheet deletes every sheet in f except the one at sheetIndex
// (0-based position in f.GetSheetList()) and returns the kept sheet name.
// Returns an error if sheetIndex is out of range (R8); the caller must clean
// up the file and any temp copy in that case.
func selectAndKeepSheet(f *excelize.File, sheetIndex int) (string, error) {
	sheetList := f.GetSheetList()
	if sheetIndex >= len(sheetList) {
		return "", fmt.Errorf("template has %d sheet(s), expected at least %d", len(sheetList), sheetIndex+1)
	}
	base := sheetList[sheetIndex]
	for _, name := range sheetList {
		if name == base {
			continue
		}
		if err := f.DeleteSheet(name); err != nil {
			return "", err
		}
	}
	return base, nil
}

// processCourse writes one course into a fresh copy of the template and returns
// the path to the resulting temp file. The caller is responsible for removing it.
func processCourse(templatePath, outputDir, ts string, cd courseData, sheetName string, sheetIndex int, rangeDays []time.Time, signers []Signer) (string, error) {
	tempPath := filepath.Join(outputDir, fmt.Sprintf("temp_%d_%s.xlsx", cd.id, ts))
	if err := copyFile(templatePath, tempPath); err != nil {
		return "", err
	}

	f, err := excelize.OpenFile(tempPath)
	if err != nil {
		os.Remove(tempPath)
		return "", err
	}

	base, err := selectAndKeepSheet(f, sheetIndex)
	if err != nil {
		f.Close()
		os.Remove(tempPath)
		return "", err
	}

	// Force formula recalculation so COUNTIF totals are correct
	fullCalc := true
	if err := f.SetCalcProps(&excelize.CalcPropsOptions{FullCalcOnLoad: &fullCalc}); err != nil {
		f.Close()
		os.Remove(tempPath)
		return "", err
	}

	if err := fillSheet(f, base, cd, rangeDays, signers); err != nil {
		f.Close()
		os.Remove(tempPath)
		return "", err
	}

	if err := f.SetSheetName(base, sheetName); err != nil {
		f.Close()
		os.Remove(tempPath)
		return "", err
	}
	if err := f.SaveAs(tempPath); err != nil {
		f.Close()
		os.Remove(tempPath)
		return "", err
	}
	f.Close()
	if err := dedupeCommentShapeIDs(tempPath); err != nil {
		os.Remove(tempPath)
		return "", err
	}
	return tempPath, nil
}

// dominantTemplateBorder returns the most frequent border among the attendance
// cells of row rosterFirstRow, scanning months in monthNames order and days in
// ascending order so ties resolve the same way on every run. The first column
// of a month block carries the block's left edge and the last one a different
// right edge, so no single cell represents the template; the dominant border
// does, and it is what the previous "first cell wins" sampling produced in the
// vast majority of runs (its map iteration order made the choice random).
func dominantTemplateBorder(f *excelize.File, sheet string, colMap map[string]map[int]int) []excelize.Border {
	counts := map[string]int{}
	borders := map[string][]excelize.Border{}
	var order []string
	for _, month := range monthNames {
		days, ok := colMap[month]
		if !ok {
			continue
		}
		dayNumbers := make([]int, 0, len(days))
		for day := range days {
			dayNumbers = append(dayNumbers, day)
		}
		sort.Ints(dayNumbers)
		for _, day := range dayNumbers {
			ref, _ := excelize.CoordinatesToCellName(days[day], rosterFirstRow)
			styleIdx, _ := f.GetCellStyle(sheet, ref)
			s, err := f.GetStyle(styleIdx)
			if err != nil {
				continue
			}
			key := borderKey(s.Border)
			if _, seen := counts[key]; !seen {
				order = append(order, key)
				borders[key] = s.Border
			}
			counts[key]++
		}
	}
	best := ""
	for _, key := range order {
		if best == "" || counts[key] > counts[best] {
			best = key
		}
	}
	if best == "" {
		return nil
	}
	return borders[best]
}

func borderKey(borders []excelize.Border) string {
	parts := make([]string, 0, len(borders))
	for _, b := range borders {
		parts = append(parts, fmt.Sprintf("%s|%d|%s", b.Type, b.Style, b.Color))
	}
	sort.Strings(parts)
	return strings.Join(parts, ";")
}

// fillSheet writes one course into an already-selected sheet of f: column map,
// border sampling, styles, roster, grade/shift, signers, absence marks,
// comments and the "A" fill for rangeDays. It does not save, rename or close f.
func fillSheet(f *excelize.File, sheet string, cd courseData, rangeDays []time.Time, signers []Signer) error {
	colMap, err := getColumnMap(f, sheet)
	if err != nil {
		return err
	}

	templateBorder := dominantTemplateBorder(f, sheet, colMap)

	styleF, err := f.NewStyle(&excelize.Style{Border: templateBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"FFC7CE"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}
	styleAT, err := f.NewStyle(&excelize.Style{Border: templateBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"FFEB9C"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}
	styleJ, err := f.NewStyle(&excelize.Style{Border: templateBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"C6EFCE"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}
	styleP, err := f.NewStyle(&excelize.Style{Border: templateBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"DDEBF7"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}

	noteBorder := appendDiagonalBorder(templateBorder)
	styleFNote, err := f.NewStyle(&excelize.Style{Border: noteBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"FFC7CE"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}
	styleATNote, err := f.NewStyle(&excelize.Style{Border: noteBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"FFEB9C"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}
	styleJNote, err := f.NewStyle(&excelize.Style{Border: noteBorder, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"C6EFCE"}}, Alignment: &excelize.Alignment{Horizontal: "center"}})
	if err != nil {
		return err
	}

	rows := buildRosterRows(cd.roster, cd.records)

	if err := writeRoster(f, sheet, rows); err != nil {
		return err
	}
	if err := writeGradeAndShift(f, sheet, cd); err != nil {
		return err
	}

	if len(signers) > 0 {
		if err := writeSigners(f, sheet, signers); err != nil {
			return err
		}
	}

	marked := map[[2]int]bool{}

	for _, r := range rows {
		for _, reg := range r.records {
			monthName := monthNames[int(reg.date.Month())-1]
			cols, ok := colMap[monthName]
			if !ok {
				continue
			}
			col, ok := cols[reg.date.Day()]
			if !ok {
				continue
			}

			displayType := reg.typ
			if reg.justified {
				displayType = "J"
			}
			cellRef, _ := excelize.CoordinatesToCellName(col, r.row)
			if err := f.SetCellValue(sheet, cellRef, displayType); err != nil { // unconditional, same as today — R9
				return err
			}

			var parts []string
			if reg.notes != "" {
				parts = append(parts, "Nota: "+reg.notes)
			}
			if reg.justificationReason != nil && *reg.justificationReason != "" {
				parts = append(parts, "Justificación: "+*reg.justificationReason)
			}
			hasNote := len(parts) > 0

			switch displayType {
			case "F":
				if hasNote {
					if err := f.SetCellStyle(sheet, cellRef, cellRef, styleFNote); err != nil {
						return err
					}
				} else {
					if err := f.SetCellStyle(sheet, cellRef, cellRef, styleF); err != nil {
						return err
					}
				}
			case "AT":
				if hasNote {
					if err := f.SetCellStyle(sheet, cellRef, cellRef, styleATNote); err != nil {
						return err
					}
				} else {
					if err := f.SetCellStyle(sheet, cellRef, cellRef, styleAT); err != nil {
						return err
					}
				}
			case "J":
				if hasNote {
					if err := f.SetCellStyle(sheet, cellRef, cellRef, styleJNote); err != nil {
						return err
					}
				} else {
					if err := f.SetCellStyle(sheet, cellRef, cellRef, styleJ); err != nil {
						return err
					}
				}
			}
			marked[[2]int{r.row, col}] = true

			if hasNote {
				text := strings.Join(parts, "\n")
				width, height := commentBoxSize(text)
				if err := f.AddComment(sheet, excelize.Comment{
					Cell:      cellRef,
					Author:    "Sistema",
					Width:     width,
					Height:    height,
					Paragraph: []excelize.RichTextRun{{Text: text}},
				}); err != nil {
					return err
				}
			}
		}
	}

	for _, r := range rows {
		for _, businessDay := range rangeDays {
			monthName := monthNames[int(businessDay.Month())-1]
			cols, ok := colMap[monthName]
			if !ok {
				continue
			}
			col, ok := cols[businessDay.Day()]
			if !ok {
				continue
			}
			if marked[[2]int{r.row, col}] {
				continue
			}
			cellRef, _ := excelize.CoordinatesToCellName(col, r.row)
			if r.student.withdrawal != nil && !r.student.withdrawal.visibleOn(businessDay) {
				// El día ya no cuenta para el estudiante retirado: se borra la
				// "A" que trae la plantilla para que no entre en los totales.
				if err := f.SetCellValue(sheet, cellRef, ""); err != nil {
					return err
				}
				marked[[2]int{r.row, col}] = true
				continue
			}
			if err := f.SetCellValue(sheet, cellRef, "A"); err != nil {
				return err
			}
			if err := f.SetCellStyle(sheet, cellRef, cellRef, styleP); err != nil {
				return err
			}
			marked[[2]int{r.row, col}] = true
		}
	}

	return nil
}

// ── signers ───────────────────────────────────────────────────────────────────

type Signer struct {
	Name  string `json:"name"`
	Title string `json:"title"`
	Label string `json:"label"`
}

// signerDisplayName returns "TITLE NAME" or just "NAME" when title is empty,
// always uppercased.
func signerDisplayName(s Signer) string {
	name := strings.ToUpper(strings.TrimSpace(s.Name))
	title := strings.ToUpper(strings.TrimSpace(s.Title))
	if title != "" {
		return title + " " + name
	}
	return name
}

const (
	colHomeroomTeacher  = 4  // D
	colFloorInspector   = 26 // Z
	colGeneralInspector = 45 // AS
	colPrincipal        = 64 // BL
)

// labelToSignatureCol maps a signature_label to the column index (1-based) for
// row 44/45 of the template. Returns 0 when the label does not match any slot.
func labelToSignatureCol(label string) int {
	upper := strings.ToUpper(strings.TrimSpace(label))
	switch {
	case strings.Contains(upper, "DOCENTE TUTOR") || strings.Contains(upper, "DOCENTE TUTORA"):
		return colHomeroomTeacher
	case strings.Contains(upper, "INSPECTOR PISO") || (strings.Contains(upper, "INSPECTOR") && strings.Contains(upper, "PISO")):
		return colFloorInspector
	case upper == "INSPECTOR GENERAL":
		return colGeneralInspector
	case strings.Contains(upper, "RECTOR"):
		return colPrincipal
	}
	return 0
}

// writeSigners writes signer name (row 44) and label (row 45) to the template,
// and also sets cell A7 to the tutor/inspector signer's display name.
func writeSigners(f *excelize.File, sheet string, signers []Signer) error {
	for _, s := range signers {
		col := labelToSignatureCol(s.Label)
		if col == 0 {
			continue
		}
		nameRef, _ := excelize.CoordinatesToCellName(col, 44)
		labelRef, _ := excelize.CoordinatesToCellName(col, 45)
		if err := f.SetCellValue(sheet, nameRef, signerDisplayName(s)); err != nil {
			return err
		}
		if err := f.SetCellValue(sheet, labelRef, s.Label); err != nil {
			return err
		}

		// A7 (under "INSPECTORA/DOCENTE TUTOR") reflects the docente tutor or
		// either inspector variant — not the rector. Reuses the same `col`
		// classification as the signature block so both stay in sync.
		if col == colHomeroomTeacher || col == colFloorInspector || col == colGeneralInspector {
			if err := f.SetCellValue(sheet, "A7", signerDisplayName(s)); err != nil {
				return err
			}
		}
	}
	return nil
}

// ── handler ───────────────────────────────────────────────────────────────────

// withdrawalColumnsSQL calcula el último día visible del retiro activo de una
// matrícula, con el mismo criterio que aplica el backend al filtrar los
// registros visibles de un estudiante retirado: según stats_visibility, el
// último día visible es la fecha del retiro, el día anterior al inicio del
// trimestre que la contiene, o ninguno (retiro de todo el año).
// Necesita el alias m para las matrículas y w para el retiro activo.
const withdrawalColumnsSQL = `
  w.withdrawal_date,
  CASE w.stats_visibility
    WHEN 'whole_year' THEN NULL
    WHEN 'until_quarter_start' THEN COALESCE((
      SELECT q.start_date - 1 FROM quarters q
       WHERE q.academic_year_id = m.academic_year_id AND q.deleted_at IS NULL
         AND q.start_date <= w.withdrawal_date AND q.end_date >= w.withdrawal_date
       ORDER BY q.start_date ASC LIMIT 1), w.withdrawal_date)
    ELSE w.withdrawal_date
  END AS ultimo_dia_visible`

func exportExcelHandler(pool *pgxpool.Pool, templatePath, outputDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()

		// 1 — integer params.
		institutionID, errI := strconv.Atoi(q.Get("institution_id"))
		academicYearID, errY := strconv.Atoi(q.Get("academic_year_id"))
		courseIDs, errC := parseCourseIDs(map[string][]string(q))
		if errI != nil || errY != nil || errC != nil {
			http.Error(w, "institution_id, course_ids y academic_year_id deben ser enteros", http.StatusBadRequest)
			return
		}

		// 2 — mode is required.
		mode, err := parseExportMode(q.Get("mode"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// 3 — params not valid for the mode.
		if err := checkModeParams(mode, q); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// 4 — quarter mode: which trimester.
		sheetIndex := 0
		if mode == modeQuarter {
			idx, errQ := resolveTrimesterSheetIndex(q.Get("quarter_sequence"), q.Get("quarter_name"))
			if errQ != nil {
				http.Error(w, errQ.Error(), http.StatusBadRequest)
				return
			}
			sheetIndex = idx
		}

		// 5 — student filter, already deduplicated.
		enrollmentIDs, _, err := parseIntList(map[string][]string(q), "enrollment_ids")
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		var keepEnrollments map[int]bool
		if len(enrollmentIDs) > 0 {
			keepEnrollments = make(map[int]bool, len(enrollmentIDs))
			for _, id := range enrollmentIDs {
				keepEnrollments[id] = true
			}
		}

		// 6 — custom mode: the range.
		dateFromStr := q.Get("date_from")
		dateToStr := q.Get("date_to")
		var dateFrom, dateTo time.Time
		if mode == modeCustom {
			dateFrom, err = time.Parse("2006-01-02", dateFromStr)
			if err != nil {
				http.Error(w, "Formato de fecha inválido. Use AAAA-MM-DD", http.StatusBadRequest)
				return
			}
			dateTo, err = time.Parse("2006-01-02", dateToStr)
			if err != nil {
				http.Error(w, "Formato de fecha inválido. Use AAAA-MM-DD", http.StatusBadRequest)
				return
			}
			if dateFrom.After(dateTo) {
				http.Error(w, "date_from no puede ser posterior a date_to", http.StatusBadRequest)
				return
			}
		}

		var signers []Signer
		if raw := q.Get("signers"); raw != "" {
			if err := json.Unmarshal([]byte(raw), &signers); err != nil {
				http.Error(w, "signers no es un JSON válido", http.StatusBadRequest)
				return
			}
		}

		ctx := r.Context()

		// 7a — las matrículas del filtro tienen que pertenecer al pedido (R2).
		if len(enrollmentIDs) > 0 {
			rows, err := pool.Query(ctx, `
				SELECT m.id FROM enrollments m
				 WHERE m.id = ANY($1) AND m.institution_id = $2 AND m.academic_year_id = $3
				   AND m.course_id = ANY($4) AND m.deleted_at IS NULL
			`, enrollmentIDs, institutionID, academicYearID, courseIDs)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			found := map[int]bool{}
			for rows.Next() {
				var id int
				if err := rows.Scan(&id); err != nil {
					rows.Close()
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
				found[id] = true
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			requested := append([]int(nil), enrollmentIDs...)
			sort.Ints(requested)
			for _, id := range requested {
				if !found[id] {
					http.Error(w, fmt.Sprintf("Matrícula %d no encontrada", id), http.StatusNotFound)
					return
				}
			}
		}

		// 7b — los trimestres configurados del año lectivo (S3).
		quarterRows, err := pool.Query(ctx, `
			SELECT sequence_number, start_date, end_date FROM quarters
			 WHERE institution_id = $1 AND academic_year_id = $2 AND deleted_at IS NULL
			   AND sequence_number BETWEEN 1 AND 3
			   AND start_date IS NOT NULL AND end_date IS NOT NULL
		`, institutionID, academicYearID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		var quarters []quarterRange
		for quarterRows.Next() {
			var q quarterRange
			if err := quarterRows.Scan(&q.sequence, &q.start, &q.end); err != nil {
				quarterRows.Close()
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			quarters = append(quarters, q)
		}
		quarterRows.Close()
		if err := quarterRows.Err(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		// 7c — los rangos de cada hoja según el modo (422).
		var sheets []sheetRange
		var windowFrom, windowTo time.Time
		switch mode {
		case modeQuarter:
			sr, rangeErr := quarterModeRange(quarters, sheetIndex+1)
			if rangeErr != nil {
				http.Error(w, rangeErr.Error(), http.StatusUnprocessableEntity)
				return
			}
			sheets = []sheetRange{sr}
			windowFrom, windowTo = sr.from, sr.to
		case modeFullYear:
			sr, start, end, rangeErr := fullYearRanges(quarters)
			if rangeErr != nil {
				http.Error(w, rangeErr.Error(), http.StatusUnprocessableEntity)
				return
			}
			sheets, windowFrom, windowTo = sr, start, end
		case modeCustom:
			sr, rangeErr := customRanges(quarters, dateFrom, dateTo)
			if rangeErr != nil {
				http.Error(w, rangeErr.Error(), http.StatusUnprocessableEntity)
				return
			}
			sheets, windowFrom, windowTo = sr, dateFrom, dateTo
		}

		// 7d — por curso: la fila del curso (404), las faltas de la ventana y
		// la nómina; por hoja: las faltas de esa hoja, la visibilidad y el filtro.
		perCourse := make([][]courseSheet, 0, len(courseIDs))
		courseNames := make([]string, 0, len(courseIDs))
		hasRows := make([]bool, 0, len(courseIDs))
		for _, courseID := range courseIDs {
			cd, queryErr := queryCourseData(ctx, pool, courseID, institutionID, academicYearID, windowFrom, windowTo)
			if queryErr != nil {
				var notFound courseNotFoundError
				if errors.As(queryErr, &notFound) {
					http.Error(w, notFound.Error(), http.StatusNotFound)
					return
				}
				http.Error(w, queryErr.Error(), http.StatusInternalServerError)
				return
			}

			var courseSheets []courseSheet
			courseHasRows := false
			for _, sr := range sheets {
				sheetCD := cd
				var recs []absenceRecord
				if !sr.empty {
					for _, rec := range cd.records {
						if !rec.date.Before(sr.from) && !rec.date.After(sr.to) {
							recs = append(recs, rec)
						}
					}
				}
				sheetCD.records = recs
				sheetCD = visibleCourseData(sheetCD, sr.visibleFrom)
				sheetCD = filterEnrollments(sheetCD, keepEnrollments)
				if limitErr := rosterCapacityError(cd.name, len(sheetCD.roster)); limitErr != nil {
					http.Error(w, limitErr.Error(), http.StatusUnprocessableEntity)
					return
				}
				if len(sheetCD.roster) > 0 {
					courseHasRows = true
				}
				courseSheets = append(courseSheets, courseSheet{index: sr.index, cd: sheetCD, days: sr.days})
			}
			perCourse = append(perCourse, courseSheets)
			courseNames = append(courseNames, cd.name)
			hasRows = append(hasRows, courseHasRows)
		}

		// 7e — un curso sin estudiantes tumba el export entero (R9).
		if err := emptyCoursesError(courseNames, hasRows); err != nil {
			http.Error(w, err.Error(), http.StatusUnprocessableEntity)
			return
		}

		// 8 — solo aquí se escriben archivos temporales.
		ts := time.Now().Format("20060102_150405")
		var tempPaths []string
		defer func() {
			for _, p := range tempPaths {
				os.Remove(p)
			}
		}()

		var outputPath, filename, contentType string

		if mode == modeQuarter {
			sheetNames := make([]string, len(courseNames))
			usedNames := map[string]bool{}
			for i, name := range courseNames {
				sheetName := truncateSheetName(name)
				for j := 2; usedNames[sheetName]; j++ {
					sheetName = truncateSheetName(fmt.Sprintf("%s (%d)", name, j))
				}
				usedNames[sheetName] = true
				sheetNames[i] = sheetName
			}

			for i, courseSheets := range perCourse {
				p, processErr := processCourse(templatePath, outputDir, ts, courseSheets[0].cd, sheetNames[i], sheetIndex, courseSheets[0].days, signers)
				if processErr != nil {
					http.Error(w, processErr.Error(), http.StatusInternalServerError)
					return
				}
				tempPaths = append(tempPaths, p)
			}

			outputPath = tempPaths[0]
			if len(tempPaths) > 1 {
				if err := mergeWorkbooks(outputPath, tempPaths[1:], sheetNames[1:]); err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
			}
			if err := stripExternalLinks(outputPath); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			startStr := sheets[0].from.Format("2006-01-02")
			endStr := sheets[0].to.Format("2006-01-02")
			if len(courseNames) == 1 {
				filename = fmt.Sprintf("absences_%s_%s_%s.xlsx", sanitizeFilename(courseNames[0]), startStr, endStr)
			} else {
				filename = fmt.Sprintf("asistencias_%s_%s.xlsx", startStr, endStr)
			}
			contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
		} else {
			modeTag := "full_year"
			suffix := fmt.Sprintf("full_year_%s_%s", windowFrom.Format("2006-01-02"), windowTo.Format("2006-01-02"))
			zipName := fmt.Sprintf("asistencias_full_year_%s_%s.zip", windowFrom.Format("2006-01-02"), windowTo.Format("2006-01-02"))
			if mode == modeCustom {
				modeTag = "custom"
				suffix = fmt.Sprintf("%s_%s", dateFromStr, dateToStr)
				zipName = fmt.Sprintf("asistencias_%s_%s.zip", dateFromStr, dateToStr)
			}

			entryNames := make([]string, 0, len(courseNames))
			for i, courseSheets := range perCourse {
				p, processErr := processCourseSheets(templatePath, outputDir, ts, modeTag, courseIDs[i], courseSheets, signers)
				if processErr != nil {
					http.Error(w, processErr.Error(), http.StatusInternalServerError)
					return
				}
				tempPaths = append(tempPaths, p)
				entryNames = append(entryNames, fmt.Sprintf("absences_%s_%s.xlsx", sanitizeFilename(courseNames[i]), suffix))
			}

			if len(tempPaths) == 1 {
				outputPath = tempPaths[0]
				filename = entryNames[0]
				contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
			} else {
				zipPath := filepath.Join(outputDir, fmt.Sprintf("temp_%s_%s.zip", modeTag, ts))
				xlsxPaths := append([]string(nil), tempPaths...)
				// Registrado antes de escribirlo: el defer lo borra también si writeZip falla (R8f).
				tempPaths = append(tempPaths, zipPath)
				if err := writeZip(zipPath, xlsxPaths, uniqueEntryNames(entryNames)); err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
				outputPath = zipPath
				filename = zipName
				contentType = "application/zip"
			}
		}

		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
		http.ServeFile(w, r, outputPath)
	}
}

// courseNotFoundError marca la fila de curso que no existe: el handler la
// responde con 404 y su texto.
type courseNotFoundError struct {
	id int
}

func (e courseNotFoundError) Error() string {
	return fmt.Sprintf("Curso %d no encontrado", e.id)
}

// queryCourseData carga un curso: su fila, las faltas de la ventana [from, to]
// y la nómina. Un curso que no pertenece a la institución devuelve
// courseNotFoundError.
func queryCourseData(ctx context.Context, pool *pgxpool.Pool, courseID, institutionID, academicYearID int, from, to time.Time) (courseData, error) {
	var cd courseData
	cd.id = courseID
	if err := pool.QueryRow(ctx,
		"SELECT name, shift, COALESCE(full_name, ''), COALESCE(section, '') FROM courses WHERE id = $1 AND institution_id = $2",
		courseID, institutionID,
	).Scan(&cd.name, &cd.shift, &cd.fullName, &cd.section); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return cd, courseNotFoundError{id: courseID}
		}
		return cd, err
	}

	// Las faltas se piden por matrícula y fecha: cada una vuelve a la
	// fila de su estudiante por id de matrícula, sin volver a leer
	// nombres del Excel.
	rows, err := pool.Query(ctx, `
		SELECT
		  m.id AS enrollment_id,
		  a.date,
		  a.type,
		  COALESCE(a.notes, '') AS notes,
		  EXISTS (
		    SELECT 1 FROM justification_absences ja WHERE ja.absence_id = a.id
		  ) AS is_justified,
		  (SELECT j.reason FROM justification_absences ja
		   JOIN justifications j ON j.id = ja.justification_id
		   WHERE ja.absence_id = a.id LIMIT 1) AS justification_reason,
		`+withdrawalColumnsSQL+`
		FROM absences a
		JOIN enrollments m ON m.id = a.enrollment_id
		LEFT JOIN student_withdrawals w
		       ON w.enrollment_id = m.id AND w.reverted_at IS NULL
		WHERE m.course_id = $1
		  AND m.academic_year_id = $2
		  AND a.date BETWEEN $3 AND $4
		  AND m.institution_id = $5
		  AND a.deleted_at IS NULL
		  AND m.deleted_at IS NULL
		ORDER BY m.id, a.date
	`, courseID, academicYearID, from, to, institutionID)
	if err != nil {
		return cd, err
	}
	cd.records, err = scanAbsenceRows(rows)
	if err != nil {
		return cd, err
	}

	// La nómina se pide ordenada por nombre: el número de lista es la
	// posición del estudiante en esa lista. El orden sale de la
	// collation de students.name (es-EC-x-icu), que coloca la Ñ entre
	// la N y la O; el id desempata a los nombres repetidos para que el
	// número no cambie entre exportaciones.
	rosterRows, err := pool.Query(ctx, `
		SELECT m.id AS enrollment_id,
		       e.name AS student_name,
		`+withdrawalColumnsSQL+`
		FROM enrollments m
		JOIN students e ON e.id = m.student_id
		LEFT JOIN student_withdrawals w
		       ON w.enrollment_id = m.id AND w.reverted_at IS NULL
		WHERE m.course_id = $1
		  AND m.academic_year_id = $2
		  AND m.institution_id = $3
		  AND m.deleted_at IS NULL
		  AND e.deleted_at IS NULL
		ORDER BY e.name, e.id
	`, courseID, academicYearID, institutionID)
	if err != nil {
		return cd, err
	}
	cd.roster, err = scanRosterRows(rosterRows)
	if err != nil {
		return cd, err
	}

	return cd, nil
}

// scanAbsenceRows lee las faltas de la ventana: cada fila trae su matrícula, su
// fecha y los datos del retiro activo. Una lectura cortada devuelve error y
// ninguna falta.
func scanAbsenceRows(rows pgx.Rows) ([]absenceRecord, error) {
	var records []absenceRecord
	for rows.Next() {
		var rec absenceRecord
		var withdrawalDate, lastVisible *time.Time
		if err := rows.Scan(&rec.enrollmentID, &rec.date, &rec.typ, &rec.notes, &rec.justified, &rec.justificationReason, &withdrawalDate, &lastVisible); err != nil {
			rows.Close()
			return nil, err
		}
		if withdrawalDate != nil {
			rec.withdrawal = &withdrawal{date: *withdrawalDate, lastVisibleDay: lastVisible}
		}
		records = append(records, rec)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return records, nil
}

// scanRosterRows lee la nómina: cada fila trae la matrícula, el nombre del
// estudiante y los datos del retiro activo. Una lectura cortada devuelve error
// y ningún estudiante.
func scanRosterRows(rows pgx.Rows) ([]rosterStudent, error) {
	var roster []rosterStudent
	for rows.Next() {
		var student rosterStudent
		var withdrawalDate, lastVisible *time.Time
		if err := rows.Scan(&student.enrollmentID, &student.studentName, &withdrawalDate, &lastVisible); err != nil {
			rows.Close()
			return nil, err
		}
		if withdrawalDate != nil {
			student.withdrawal = &withdrawal{date: *withdrawalDate, lastVisibleDay: lastVisible}
		}
		roster = append(roster, student)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return roster, nil
}
