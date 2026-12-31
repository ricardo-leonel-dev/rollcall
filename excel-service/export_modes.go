package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"
)

// errBadEnrollmentIDs is the exact R2a body: the handler sends err.Error() as
// the plain-text response, so the text is the contract with backend feature 85.
var errBadEnrollmentIDs = errors.New("enrollment_ids debe ser una lista de enteros positivos")

// errBadMode is the exact R4a/b body.
var errBadMode = errors.New("mode debe ser quarter, full_year o custom")

// parseIntList parses q[key] as a comma-separated list of positive integers,
// deduplicated in first-occurrence order. present=false when the key is absent;
// an empty or malformed value, or any id <= 0, is an error with the R2a message.
func parseIntList(q map[string][]string, key string) (ids []int, present bool, err error) {
	vals, ok := q[key]
	if !ok {
		return nil, false, nil
	}
	raw := ""
	if len(vals) > 0 {
		raw = vals[0]
	}
	if strings.TrimSpace(raw) == "" {
		return nil, true, errBadEnrollmentIDs
	}
	seen := map[int]bool{}
	for _, part := range strings.Split(raw, ",") {
		id, convErr := strconv.Atoi(strings.TrimSpace(part))
		if convErr != nil || id <= 0 {
			return nil, true, errBadEnrollmentIDs
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	return ids, true, nil
}

type exportMode int

const (
	modeQuarter exportMode = iota + 1
	modeFullYear
	modeCustom
)

// parseExportMode maps "quarter", "full_year", "custom"; anything else
// (including "") is an error with the R4a/b message.
func parseExportMode(raw string) (exportMode, error) {
	switch raw {
	case "quarter":
		return modeQuarter, nil
	case "full_year":
		return modeFullYear, nil
	case "custom":
		return modeCustom, nil
	}
	return 0, errBadMode
}

// checkModeParams returns the R4 c/d/f/g/h error for params that are not valid
// for mode, nil otherwise. A param counts as sent when its value is non-empty.
func checkModeParams(mode exportMode, q url.Values) error {
	sent := func(key string) bool { return q.Get(key) != "" }
	datesSent := sent("date_from") || sent("date_to")
	quarterSent := sent("quarter_sequence") || sent("quarter_name")

	switch mode {
	case modeQuarter:
		if datesSent {
			return errors.New("date_from y date_to no se pueden usar con mode=quarter")
		}
		if !quarterSent {
			return errors.New("quarter_sequence o quarter_name es obligatorio con mode=quarter")
		}
	case modeFullYear:
		if datesSent {
			return errors.New("date_from y date_to no se pueden usar con mode=full_year")
		}
		if quarterSent {
			return errors.New("quarter_sequence y quarter_name no se pueden usar con mode=full_year")
		}
	case modeCustom:
		if quarterSent {
			return errors.New("quarter_sequence y quarter_name no se pueden usar con mode=custom")
		}
	}
	return nil
}

// filterEnrollments keeps only the roster rows and absence records whose
// enrollment id is in keep. It runs AFTER visibleCourseData, so the kept rows
// keep their course-roster number (R3). Returns a copy; never mutates cd's
// slices. keep == nil means no filter (returns cd unchanged).
func filterEnrollments(cd courseData, keep map[int]bool) courseData {
	if keep == nil {
		return cd
	}
	filtered := cd
	var roster []rosterStudent
	for _, student := range cd.roster {
		if keep[student.enrollmentID] {
			roster = append(roster, student)
		}
	}
	var records []absenceRecord
	for _, rec := range cd.records {
		if keep[rec.enrollmentID] {
			records = append(records, rec)
		}
	}
	filtered.roster = roster
	filtered.records = records
	return filtered
}

// quarterRange is one configured row of the quarters table (S3).
type quarterRange struct {
	sequence   int // 1..3
	start, end time.Time
}

// sheetRange is what one template sheet of a course file is filled with.
type sheetRange struct {
	index       int         // 0-based template sheet index (= sequence - 1)
	visibleFrom time.Time   // date for visibleCourseData (roster visibility + numbering)
	from, to    time.Time   // absence window; meaningful only when !empty
	days        []time.Time // businessDays(from, to); nil when empty
	empty       bool        // full_year, trimester not configured (S5, S12)
}

// quarterModeRange returns the sheet of trimester seq filled with its full
// configured range (R5), or the exact 422 body when it is not configured (R5c).
func quarterModeRange(quarters []quarterRange, seq int) (sheetRange, error) {
	for _, q := range quarters {
		if q.sequence == seq {
			return sheetRange{
				index:       seq - 1,
				visibleFrom: q.start,
				from:        q.start,
				to:          q.end,
				days:        businessDays(q.start, q.end),
			}, nil
		}
	}
	return sheetRange{}, fmt.Errorf("El trimestre %d no tiene fechas configuradas en el año lectivo", seq)
}

// fullYearRanges returns the three trimester sheets in template order plus the
// year range (R6). A trimester that is not configured gets an empty sheet whose
// roster is visible as of the year range start (S5, S12); no configured
// trimester at all is the 422 of R6d.
func fullYearRanges(quarters []quarterRange) (sheets []sheetRange, start, end time.Time, err error) {
	if len(quarters) == 0 {
		return nil, time.Time{}, time.Time{}, errors.New("El año lectivo no tiene trimestres configurados")
	}
	configured := make(map[int]quarterRange, len(quarters))
	start, end = quarters[0].start, quarters[0].end
	for _, q := range quarters {
		configured[q.sequence] = q
		if q.start.Before(start) {
			start = q.start
		}
		if q.end.After(end) {
			end = q.end
		}
	}
	for seq := 1; seq <= trimesterSheetCount; seq++ {
		q, ok := configured[seq]
		if !ok {
			sheets = append(sheets, sheetRange{index: seq - 1, visibleFrom: start, empty: true})
			continue
		}
		sheets = append(sheets, sheetRange{
			index:       seq - 1,
			visibleFrom: q.start,
			from:        q.start,
			to:          q.end,
			days:        businessDays(q.start, q.end),
		})
	}
	return sheets, start, end, nil
}

// customRanges returns, in template order, only the sheets of the configured
// trimesters the range crosses, each clipped to its part of the range (R7).
// Days in no configured trimester get no sheet and no data (S6). Crossing none
// is the 422 of R7d.
func customRanges(quarters []quarterRange, from, to time.Time) ([]sheetRange, error) {
	configured := make(map[int]quarterRange, len(quarters))
	for _, q := range quarters {
		configured[q.sequence] = q
	}
	var sheets []sheetRange
	for seq := 1; seq <= trimesterSheetCount; seq++ {
		q, ok := configured[seq]
		if !ok || q.start.After(to) || q.end.Before(from) {
			continue
		}
		sheetFrom, sheetTo := q.start, q.end
		if from.After(sheetFrom) {
			sheetFrom = from
		}
		if to.Before(sheetTo) {
			sheetTo = to
		}
		sheets = append(sheets, sheetRange{
			index:       seq - 1,
			visibleFrom: sheetFrom,
			from:        sheetFrom,
			to:          sheetTo,
			days:        businessDays(sheetFrom, sheetTo),
		})
	}
	if len(sheets) == 0 {
		return nil, fmt.Errorf("El rango %s a %s no cruza ningún trimestre configurado",
			from.Format("2006-01-02"), to.Format("2006-01-02"))
	}
	return sheets, nil
}

// emptyCoursesError returns nil when every course has a roster row in at
// least one of its sheets, otherwise an error with the R9 Spanish body naming
// the failing courses in input order.
func emptyCoursesError(names []string, hasRows []bool) error {
	var failing []string
	for i, name := range names {
		if i < len(hasRows) && hasRows[i] {
			continue
		}
		failing = append(failing, name)
	}
	switch len(failing) {
	case 0:
		return nil
	case 1:
		return fmt.Errorf("El curso %s no tiene estudiantes para exportar", failing[0])
	default:
		return fmt.Errorf("Los cursos %s no tienen estudiantes para exportar", strings.Join(failing, ", "))
	}
}

// courseSheet is one sheet of a full_year/custom course file.
type courseSheet struct {
	index int         // template sheet index
	cd    courseData  // already through visibleCourseData + filterEnrollments
	days  []time.Time // nil = write no attendance data (S5)
}

// processCourseSheets writes one course into a fresh template copy, deletes the
// template sheets not in sheets, keeps the rest with their template names and
// order, calls fillSheet once per sheet, then SetCalcProps, SaveAs,
// dedupeCommentShapeIDs and stripExternalLinks. Returns the temp path
// temp_<courseID>_<mode>_<ts>.xlsx; the caller removes it.
func processCourseSheets(templatePath, outputDir, ts, modeTag string, courseID int, sheets []courseSheet, signers []Signer) (string, error) {
	tempPath := filepath.Join(outputDir, fmt.Sprintf("temp_%d_%s_%s.xlsx", courseID, modeTag, ts))
	if err := copyFile(templatePath, tempPath); err != nil {
		return "", err
	}

	f, err := excelize.OpenFile(tempPath)
	if err != nil {
		os.Remove(tempPath)
		return "", err
	}

	sheetList := f.GetSheetList()
	keep := make(map[int]bool, len(sheets))
	for _, s := range sheets {
		if s.index < 0 || s.index >= len(sheetList) {
			f.Close()
			os.Remove(tempPath)
			return "", fmt.Errorf("template has %d sheet(s), expected at least %d", len(sheetList), s.index+1)
		}
		keep[s.index] = true
	}
	for i, name := range sheetList {
		if !keep[i] {
			if err := f.DeleteSheet(name); err != nil {
				f.Close()
				os.Remove(tempPath)
				return "", err
			}
		}
	}
	// full_year/custom files open on their first kept sheet.
	f.SetActiveSheet(0)

	for _, s := range sheets {
		cd := s.cd
		if s.days == nil {
			// S5: an empty sheet keeps header, roster and signers, but the
			// service writes no attendance data at all, not even the records
			// the caller may have left in cd.
			cd.records = nil
		}
		if err := fillSheet(f, sheetList[s.index], cd, s.days, signers); err != nil {
			f.Close()
			os.Remove(tempPath)
			return "", err
		}
	}

	fullCalc := true
	if err := f.SetCalcProps(&excelize.CalcPropsOptions{FullCalcOnLoad: &fullCalc}); err != nil {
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
	if err := stripExternalLinks(tempPath); err != nil {
		os.Remove(tempPath)
		return "", err
	}
	return tempPath, nil
}

// uniqueEntryNames returns base names with "_2", "_3", ... inserted before
// ".xlsx" on repeats (R8d).
func uniqueEntryNames(names []string) []string {
	out := make([]string, 0, len(names))
	used := map[string]bool{}
	for _, name := range names {
		candidate := name
		for j := 2; used[candidate]; j++ {
			candidate = strings.TrimSuffix(name, ".xlsx") + fmt.Sprintf("_%d.xlsx", j)
		}
		used[candidate] = true
		out = append(out, candidate)
	}
	return out
}

// writeZip writes files (path on disk -> entry name) into dst, in order (R8c/e).
// On any error after dst is created, dst is removed so no partial zip is left
// in OUTPUT_DIR (R8f).
func writeZip(dst string, paths, entryNames []string) (err error) {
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

	w := zip.NewWriter(out)
	for i, path := range paths {
		content, err := os.ReadFile(path)
		if err != nil {
			w.Close()
			return err
		}
		fw, err := w.Create(entryNames[i])
		if err != nil {
			w.Close()
			return err
		}
		if _, err := fw.Write(content); err != nil {
			w.Close()
			return err
		}
	}
	return w.Close()
}
