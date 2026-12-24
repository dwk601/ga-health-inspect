package inspection

import (
	"math"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	typeFood    = "food"
	typePools   = "pools"
	typeLodging = "lodging"
	typeBodyArt = "body-art"
	typeSchool  = "school"

	statusScored      = "scored"
	statusNotScored   = "not_scored"
	statusUnavailable = "unavailable"
)

var placeTypes = []string{typeFood, typePools, typeLodging, typeBodyArt, typeSchool}

type summary struct {
	ID                  string    `json:"id"`
	Name                *string   `json:"name"`
	PlaceName           *string   `json:"placeName"`
	Address             *string   `json:"address"`
	City                *string   `json:"city"`
	County              *string   `json:"county"`
	Type                *string   `json:"type"`
	PermitType          *string   `json:"permitType"`
	LastInspectionDate  *string   `json:"lastInspectionDate"`
	LastInspectionScore *float64  `json:"lastInspectionScore"`
	LastInspectionGrade *string   `json:"lastInspectionGrade"`
	ScoreStatus         string    `json:"scoreStatus"`
	LatestInspectionID  *string   `json:"latestInspectionId"`
	Coordinates         []float64 `json:"coordinates,omitempty"`
	DistanceMiles       *float64  `json:"distanceMiles,omitempty"`
}

type facility struct {
	summary
	Phone        *string `json:"phone"`
	PermitNumber *string `json:"permitNumber"`
	GooglePlaces *string `json:"googlePlaces"`
}

// latestSQL selects the given facility columns plus each facility's newest dated inspection.
// The history ordering must stay identical to inspectionsSQL so ties resolve the same way.
func latestSQL(columns, historyFilter, facilityFilter string) string {
	return `WITH latest AS (
 SELECT DISTINCT ON (facility_id) facility_id, day, state_id, gnr_id FROM (
  SELECT facility_id, inspection_date AS day, source_id::text AS sort_id, source_id AS state_id, NULL::text AS gnr_id FROM public.inspections WHERE inspection_date IS NOT NULL` + historyFilter + `
  UNION ALL
  SELECT facility_id, inspection_date, source_id, NULL, source_id FROM public.gnr_inspections WHERE true` + historyFilter + `
 ) history ORDER BY facility_id, day DESC, lpad(sort_id, 40, '0') DESC
)
SELECT f.source_id, f.name, f.address, f.permit_type, to_char(f.last_inspection_date, 'YYYY-MM-DD'), f.last_inspection_score, f.google_places, f.raw->>'city',
 to_char(l.day, 'YYYY-MM-DD'), coalesce(i.source_id::text, g.source_id), coalesce(i.score, g.score), coalesce(i.report_fields->>'grade', g.grade)` + columns + `
FROM public.facilities f
LEFT JOIN latest l ON l.facility_id = f.source_id
LEFT JOIN public.inspections i ON i.facility_id = l.facility_id AND i.source_id = l.state_id
LEFT JOIN public.gnr_inspections g ON g.source_id = l.gnr_id` + facilityFilter + `
ORDER BY f.source_id`
}

type sourceRow struct {
	id                                 string
	name, address, permit, listingDate *string
	listingScore                       *float64
	placeURL, rawCity                  *string
	latestDate, latestID               *string
	latestScore                        *float64
	latestGrade                        *string
}

func (r *sourceRow) targets(extra ...any) []any {
	return append([]any{&r.id, &r.name, &r.address, &r.permit, &r.listingDate, &r.listingScore, &r.placeURL, &r.rawCity, &r.latestDate, &r.latestID, &r.latestScore, &r.latestGrade}, extra...)
}

// summarize leaves County unset: classification is costly and runs outside the source transaction.
func (r *sourceRow) summarize() summary {
	s := summary{ID: r.id, Name: r.name, PlaceName: placeName(r.placeURL), Address: r.address, City: city(r.rawCity, r.address), Type: placeType(r.permit), PermitType: r.permit, Coordinates: coordinates(r.placeURL)}
	// A listing newer than the history has no matching inspection to take a letter from.
	if r.latestDate == nil || r.listingDate != nil && *r.listingDate > *r.latestDate {
		s.LastInspectionDate, s.LastInspectionScore = r.listingDate, r.listingScore
	} else {
		s.LastInspectionDate, s.LastInspectionScore = r.latestDate, r.latestScore
		s.LastInspectionGrade, s.LatestInspectionID = grade(r.latestGrade), r.latestID
	}
	s.ScoreStatus = scoreStatus(r.id, s.Type, s.LastInspectionScore, s.LastInspectionGrade)
	return s
}

func grade(raw *string) *string {
	if raw == nil {
		return nil
	}
	letter := strings.ToUpper(strings.TrimSpace(*raw))
	if len(letter) != 1 || !strings.Contains("ABCU", letter) {
		return nil
	}
	return &letter
}

// County-sourced pools record 0 with no letter when the inspection is not scored.
func scoreStatus(facilityID string, kind *string, score *float64, letter *string) string {
	switch {
	case score == nil:
		return statusUnavailable
	case *score == 0 && letter == nil && kind != nil && *kind == typePools && strings.HasPrefix(facilityID, "gnr:"):
		return statusNotScored
	}
	return statusScored
}

// scoreRank sorts ascending with direction 1, descending with -1, and genuine scores first.
func (s *summary) scoreRank(direction float64) float64 {
	if s.ScoreStatus != statusScored {
		return math.Inf(1)
	}
	return direction * *s.LastInspectionScore
}

// scoreWithin reports whether a genuine score meets the given bounds, if any.
func (s *summary) scoreWithin(lowest, highest *float64) bool {
	if lowest == nil && highest == nil {
		return true
	}
	return s.ScoreStatus == statusScored && (lowest == nil || *s.LastInspectionScore >= *lowest) && (highest == nil || *s.LastInspectionScore <= *highest)
}

var bodyArtPermits = []string{"BODY PIERCING", "TATTOOING", "MICROBLADING"}

func placeType(permit *string) *string {
	if permit == nil {
		return nil
	}
	var kind string
	switch value := *permit; {
	case value == "Food Service" || value == "Restaurant" || strings.HasPrefix(value, "Permanent: Risk Type") ||
		value == "Mobile" || value == "Mobile Base of Operation" || value == "Institutional":
		kind = typeFood
	case slices.Contains([]string{"Swimming Pool", "Seasonal Pool", "Year-Round Pool"}, strings.TrimSuffix(value, " - Additional")):
		kind = typePools
	case value == "Tourist Accommodation" || strings.HasPrefix(value, "Permanent: >") && strings.HasSuffix(value, "Rooms"):
		kind = typeLodging
	case !slices.ContainsFunc(strings.Split(value, "/"), func(part string) bool { return !slices.Contains(bodyArtPermits, part) }):
		kind = typeBodyArt
	case value == "School":
		kind = typeSchool
	default:
		return nil
	}
	return &kind
}

var localityPattern = regexp.MustCompile(`(?i)(?:^|,)\s*([^,\d]+?)\s*,\s*(?:GA|Georgia)\b\.?(?:\s+\d{5}(?:-?\d{4})?)?\s*$`)

func city(explicit, address *string) *string {
	if explicit != nil {
		if label := cityLabel(*explicit); label != "" {
			return &label
		}
	}
	if address == nil {
		return nil
	}
	lines := strings.Split(strings.TrimSpace(*address), "\n")
	match := localityPattern.FindStringSubmatch(strings.TrimSpace(lines[len(lines)-1]))
	if match == nil {
		return nil
	}
	if label := cityLabel(match[1]); label != "" {
		return &label
	}
	return nil
}

func mixedCase(s string) bool { return s != strings.ToUpper(s) && s != strings.ToLower(s) }

// cityLabel keeps deliberate capitalization and title-cases all-caps or all-lowercase names.
func cityLabel(raw string) string {
	label := strings.Join(strings.Fields(raw), " ")
	if !strings.ContainsFunc(label, unicode.IsLetter) || mixedCase(label) {
		return label
	}
	words := strings.Fields(strings.ToLower(label))
	for i, word := range words {
		letters := []rune(word)
		letters[0] = unicode.ToUpper(letters[0])
		if len(letters) > 2 && strings.HasPrefix(word, "mc") {
			letters[2] = unicode.ToUpper(letters[2])
		}
		words[i] = string(letters)
	}
	return strings.Join(words, " ")
}
