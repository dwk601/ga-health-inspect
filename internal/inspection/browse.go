package inspection

import (
	"bytes"
	"cmp"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	_ "time/tzdata" // The runtime image has no timezone database.
	"unicode"
	"unicode/utf8"

	"ga-health-inspect/internal/httpencoding"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const (
	browseBodyLimit = 8 * 1024
	stateLimit      = 40
	spatialLimit    = 20
	maxLimit        = 100
	// spreadPage matches the list size the viewport ordering is grouped by.
	spreadPage = 20
	gradeMarks = "ABCU"
)

var georgia = mustLocation("America/New_York")

func mustLocation(name string) *time.Location {
	location, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return location
}

type entry struct {
	summary
	point                              int // position in the point list, -1 when unmapped
	gradeIndex                         int // index into gradeMarks, -1 when ungraded
	cityKey                            string
	title, officialName, placeText     string // lowercased
	officialNorm, placeNorm, addressed string
	haystack                           string
}

// snapshot is immutable once built.
type snapshot struct {
	generation, version, etag string
	generatedAt               time.Time
	entries                   []entry
	points                    int
	pointsGzip                []byte
	permits                   []string
	cities                    map[string]string // lowercased to label
	recent, byName            []int
	scoreAsc, scoreDesc       []int
}

type point struct {
	ID                  string    `json:"id"`
	PermitType          *string   `json:"permitType"`
	Coordinates         []float64 `json:"coordinates"`
	LastInspectionGrade *string   `json:"lastInspectionGrade"`
	LastInspectionScore *float64  `json:"lastInspectionScore"`
	ScoreStatus         string    `json:"scoreStatus"`
}

type pointSnapshot struct {
	Generation    string   `json:"generation"`
	Version       string   `json:"version"`
	Points        []point  `json:"points"`
	PermitChoices []string `json:"permitChoices"`
}

func text(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func fold(value string) string { return strings.Join(strings.Fields(strings.ToLower(value)), " ") }

func newEntry(s summary) entry {
	e := entry{summary: s, point: -1, gradeIndex: -1, cityKey: strings.ToLower(text(s.City)), officialName: fold(text(s.Name)), placeText: fold(text(s.PlaceName)), addressed: fold(text(s.Address))}
	e.officialNorm, e.placeNorm = normalizedName(e.officialName), normalizedName(e.placeText)
	e.title = e.placeText
	if e.title == "" {
		e.title = e.officialName
	}
	if e.title == "" {
		e.title = "unnamed facility"
	}
	if s.LastInspectionGrade != nil {
		e.gradeIndex = strings.Index(gradeMarks, *s.LastInspectionGrade)
	}
	county := ""
	if s.County != nil {
		county = fold(*s.County) + " county"
	}
	// NUL separates fields: queries cannot contain it, so no match spans two of them.
	e.haystack = strings.Join([]string{e.officialName, e.placeText, e.addressed, e.cityKey, county, strings.ToLower(s.ID)}, "\x00")
	return e
}

func newSnapshot(generation, version string, records []summary) (*snapshot, error) {
	s := &snapshot{generation: generation, version: version, entries: make([]entry, len(records)), permits: []string{}, cities: map[string]string{}}
	public := pointSnapshot{Generation: generation, Version: version, Points: []point{}}
	permits := map[string]bool{}
	order := make([]int, len(records))
	for i, record := range records {
		e := newEntry(record)
		if permit := text(record.PermitType); permit != "" {
			permits[permit] = true
		}
		if e.cityKey != "" {
			s.cities[e.cityKey] = *record.City
		}
		if len(record.Coordinates) == 2 {
			e.point = len(public.Points)
			public.Points = append(public.Points, point{record.ID, record.PermitType, record.Coordinates, record.LastInspectionGrade, record.LastInspectionScore, record.ScoreStatus})
		}
		s.entries[i] = e
		order[i] = i
	}
	for permit := range permits {
		s.permits = append(s.permits, permit)
	}
	slices.Sort(s.permits)
	s.points, public.PermitChoices = len(public.Points), s.permits

	slices.SortFunc(order, func(a, b int) int {
		return cmp.Or(strings.Compare(s.entries[a].title, s.entries[b].title), strings.Compare(s.entries[a].ID, s.entries[b].ID))
	})
	s.byName = order
	// The stable sorts below keep name then ID as the tie-breaker.
	s.recent = slices.Clone(order)
	slices.SortStableFunc(s.recent, func(a, b int) int {
		return strings.Compare(text(s.entries[b].LastInspectionDate), text(s.entries[a].LastInspectionDate))
	})
	byScore := func(direction float64) []int {
		rank := func(i int) float64 {
			if s.entries[i].ScoreStatus != statusScored {
				return math.Inf(1)
			}
			return direction * *s.entries[i].LastInspectionScore
		}
		sorted := slices.Clone(order)
		slices.SortStableFunc(sorted, func(a, b int) int { return cmp.Compare(rank(a), rank(b)) })
		return sorted
	}
	s.scoreAsc, s.scoreDesc = byScore(1), byScore(-1)

	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	hash := sha256.New()
	if err := json.NewEncoder(io.MultiWriter(zw, hash)).Encode(public); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	s.pointsGzip, s.etag = slices.Clone(buf.Bytes()), `W/"`+hex.EncodeToString(hash.Sum(nil))+`"`
	return s, nil
}

type browseFilters struct {
	Query    string   `json:"q"`
	Name     string   `json:"name"`
	Address  string   `json:"address"`
	Permit   string   `json:"permit"`
	City     string   `json:"city"`
	County   string   `json:"county"`
	Type     string   `json:"type"`
	Grade    []string `json:"grade"`
	Since    *int     `json:"since"`
	MinScore *float64 `json:"minScore"`
	MaxScore *float64 `json:"maxScore"`
	Sort     string   `json:"sort"`
}

type browseScope struct {
	Kind        string      `json:"kind"`
	Coordinates []float64   `json:"coordinates"`
	Radius      *float64    `json:"radius"`
	Bounds      [][]float64 `json:"bounds"`
}

type browseRequest struct {
	Filters browseFilters `json:"filters"`
	Scope   *browseScope  `json:"scope"`
	Offset  int           `json:"offset"`
	Limit   *int          `json:"limit"`
	Version string        `json:"version"`
	AsOf    string        `json:"asOf"`
}

func validCoordinates(c []float64) bool {
	return len(c) == 2 && math.Abs(c[0]) <= 180 && math.Abs(c[1]) <= 90
}

// normalize trims and defaults the request, returning an error code when it is unusable.
func (r *browseRequest) normalize() string {
	f := &r.Filters
	for _, value := range []*string{&f.Query, &f.Name, &f.Address, &f.Permit, &f.City, &f.County} {
		*value = strings.TrimSpace(*value)
		if len(*value) > 200 || !validText(*value) {
			return "invalid_filters"
		}
	}
	if r.Scope == nil {
		r.Scope = &browseScope{Kind: "state"}
	}
	scope := r.Scope
	limit, defaultSort := spatialLimit, "distance"
	switch scope.Kind {
	case "state":
		if scope.Coordinates != nil || scope.Radius != nil || scope.Bounds != nil {
			return "invalid_filters"
		}
		limit, defaultSort = stateLimit, "recent"
	case "nearby":
		if !validCoordinates(scope.Coordinates) {
			return "nearby_requires_location"
		}
		if scope.Bounds != nil || scope.Radius == nil || *scope.Radius < 1 || *scope.Radius > 100 {
			return "invalid_filters"
		}
	case "area":
		b := scope.Bounds
		if scope.Coordinates != nil || scope.Radius != nil || len(b) != 2 || !validCoordinates(b[0]) || !validCoordinates(b[1]) || b[0][0] >= b[1][0] || b[0][1] >= b[1][1] {
			return "invalid_filters"
		}
		defaultSort = "area"
	default:
		return "invalid_filters"
	}
	if f.Sort == "" {
		f.Sort = defaultSort
	}
	if !slices.Contains([]string{"recent", "score-desc", "score-asc", "name", "match"}, f.Sort) &&
		!(f.Sort == "distance" && scope.Kind == "nearby") && !(f.Sort == "area" && scope.Kind == "area") {
		return "invalid_filters"
	}
	if f.Type != "" && !slices.Contains(placeTypes, f.Type) {
		return "invalid_filters"
	}
	for i, letter := range f.Grade {
		if len(letter) != 1 || !strings.Contains(gradeMarks, letter) || slices.Contains(f.Grade[:i], letter) {
			return "invalid_filters"
		}
	}
	if f.Since != nil && !slices.Contains([]int{30, 90, 180, 365}, *f.Since) {
		return "invalid_filters"
	}
	for _, n := range []*float64{f.MinScore, f.MaxScore} {
		if n != nil && math.Abs(*n) > 10000 {
			return "invalid_filters"
		}
	}
	if f.MinScore != nil && f.MaxScore != nil && *f.MinScore > *f.MaxScore {
		return "invalid_filters"
	}
	if r.Limit == nil {
		r.Limit = &limit
	}
	if *r.Limit < 1 || *r.Limit > maxLimit || r.Offset < 0 || r.Offset > math.MaxInt32 {
		return "invalid_filters"
	}
	if r.AsOf != "" {
		if _, err := time.Parse(time.DateOnly, r.AsOf); err != nil {
			return "invalid_filters"
		}
	}
	if r.Offset > 0 && (r.Version == "" || r.AsOf == "") {
		return "invalid_filters"
	}
	return ""
}

type textQuery struct {
	whole, normalized string
	tokens            []string
}

func newTextQuery(raw string) textQuery {
	q := textQuery{whole: fold(raw)}
	q.normalized = normalizedName(q.whole)
	notWord := func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }
	for _, field := range strings.Fields(q.whole) {
		if token := strings.TrimFunc(field, notWord); token != "" {
			q.tokens = append(q.tokens, token)
		}
	}
	return q
}

func (q textQuery) matches(e *entry) bool {
	if q.whole == "" || strings.Contains(e.haystack, q.whole) || q.inName(e) {
		return true
	}
	for _, token := range q.tokens {
		if !strings.Contains(e.haystack, token) {
			return false
		}
	}
	// Punctuation-only input has no tokens and matches only literally.
	return len(q.tokens) > 0
}

func (q textQuery) inName(e *entry) bool {
	return q.normalized != "" && (strings.Contains(e.officialNorm, q.normalized) || strings.Contains(e.placeNorm, q.normalized))
}

func wordPrefix(name, query string) bool {
	for i := 0; i < len(name); {
		at := strings.Index(name[i:], query)
		if at < 0 {
			return false
		}
		at += i
		before, _ := utf8.DecodeLastRuneInString(name[:at])
		if at == 0 || !unicode.IsLetter(before) && !unicode.IsDigit(before) {
			return true
		}
		i = at + 1
	}
	return false
}

const matchRanks = 4

// rank orders matches: name prefix, word prefix, name substring, then anything else.
func (q textQuery) rank(e *entry) int {
	switch {
	case strings.HasPrefix(e.officialName, q.whole) || strings.HasPrefix(e.placeText, q.whole) ||
		q.normalized != "" && (strings.HasPrefix(e.officialNorm, q.normalized) || strings.HasPrefix(e.placeNorm, q.normalized)):
		return 0
	case wordPrefix(e.officialName, q.whole) || wordPrefix(e.placeText, q.whole):
		return 1
	case strings.Contains(e.officialName, q.whole) || strings.Contains(e.placeText, q.whole) || q.inName(e):
		return 2
	}
	return 3
}

// One bit per filter, so facets and suggestions can ignore the filter they replace.
const (
	failQuery = 1 << iota
	failCity
	failCounty
	failGrade
	failOther
)

type predicate struct {
	filters                 browseFilters
	query                   textQuery
	name, nameNorm, address string
	cutoff, asOf            string
	grades                  [len(gradeMarks)]bool
	bounds                  [][]float64
	origin                  []float64
	radius                  float64
}

func newPredicate(r browseRequest, today time.Time) predicate {
	p := predicate{filters: r.Filters, query: newTextQuery(r.Filters.Query), name: fold(r.Filters.Name), address: fold(r.Filters.Address), asOf: today.Format(time.DateOnly), bounds: r.Scope.Bounds}
	p.nameNorm = normalizedName(p.name)
	if r.Filters.Since != nil {
		p.cutoff = today.AddDate(0, 0, -*r.Filters.Since).Format(time.DateOnly)
	}
	for _, letter := range r.Filters.Grade {
		p.grades[strings.Index(gradeMarks, letter)] = true
	}
	if r.Scope.Kind == "nearby" {
		p.origin, p.radius = r.Scope.Coordinates, *r.Scope.Radius
	}
	return p
}

// inScope reports spatial membership and, for nearby scope, the distance in miles.
func (p *predicate) inScope(e *entry) (float64, bool) {
	switch {
	case p.origin != nil:
		if e.point < 0 {
			return 0, false
		}
		distance := miles(p.origin, e.Coordinates)
		return distance, distance <= p.radius
	case p.bounds != nil:
		return 0, e.point >= 0 && e.Coordinates[0] >= p.bounds[0][0] && e.Coordinates[0] <= p.bounds[1][0] &&
			e.Coordinates[1] >= p.bounds[0][1] && e.Coordinates[1] <= p.bounds[1][1]
	}
	return 0, true
}

func (p *predicate) failures(e *entry) int {
	f, failed := &p.filters, 0
	if !p.query.matches(e) {
		failed |= failQuery
	}
	if f.City != "" && !strings.EqualFold(text(e.City), f.City) {
		failed |= failCity
	}
	if f.County != "" && !strings.EqualFold(text(e.County), f.County) {
		failed |= failCounty
	}
	if len(f.Grade) > 0 && (e.gradeIndex < 0 || !p.grades[e.gradeIndex]) {
		failed |= failGrade
	}
	date := text(e.LastInspectionDate)
	switch {
	case p.name != "" && !strings.Contains(e.officialName, p.name) && !strings.Contains(e.placeText, p.name) &&
		(p.nameNorm == "" || !strings.Contains(e.officialNorm, p.nameNorm) && !strings.Contains(e.placeNorm, p.nameNorm)),
		p.address != "" && !strings.Contains(e.addressed, p.address),
		f.Permit != "" && text(e.PermitType) != f.Permit,
		f.Type != "" && text(e.Type) != f.Type,
		p.cutoff != "" && (date < p.cutoff || date > p.asOf),
		(f.MinScore != nil || f.MaxScore != nil) && (e.ScoreStatus != statusScored ||
			f.MinScore != nil && *e.LastInspectionScore < *f.MinScore || f.MaxScore != nil && *e.LastInspectionScore > *f.MaxScore):
		failed |= failOther
	}
	return failed
}

type gradeCounts struct {
	A int `json:"A"`
	B int `json:"B"`
	C int `json:"C"`
	U int `json:"U"`
}

type placeCount struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type suggestions struct {
	Cities   []placeCount `json:"cities"`
	Counties []placeCount `json:"counties"`
	Places   []summary    `json:"places"`
}

type facets struct {
	Grades   gradeCounts `json:"grades"`
	Counties []string    `json:"counties"`
	Permits  []string    `json:"permits"`
}

type browseResponse struct {
	Version         string      `json:"version"`
	Generation      string      `json:"generation"`
	GeneratedAt     string      `json:"generatedAt"`
	AsOf            string      `json:"asOf"`
	Stale           bool        `json:"stale"`
	Total           int         `json:"total"`
	MappedTotal     int         `json:"mappedTotal"`
	UnfilteredTotal int         `json:"unfilteredTotal"`
	HiddenByFilters int         `json:"hiddenByFilters"`
	Offset          int         `json:"offset"`
	Limit           int         `json:"limit"`
	NextOffset      *int        `json:"nextOffset"`
	Facilities      []summary   `json:"facilities"`
	Facets          facets      `json:"facets"`
	Suggestions     suggestions `json:"suggestions"`
	MapMask         string      `json:"mapMask"`
}

type result struct {
	selected []bool
	matches  []int
	distance []float64 // by entry, nearby scope only
}

func (s *snapshot) browse(r browseRequest, today time.Time) browseResponse {
	p := newPredicate(r, today)
	response := browseResponse{Version: s.version, Generation: s.generation, GeneratedAt: s.generatedAt.Format(time.RFC3339Nano), AsOf: p.asOf, Offset: r.Offset, Limit: *r.Limit,
		Facets: facets{Counties: countyNames(), Permits: s.permits}, Facilities: []summary{}}
	found := result{selected: make([]bool, len(s.entries))}
	if p.origin != nil {
		found.distance = make([]float64, len(s.entries))
	}
	cities, counties := s.areaCandidates(p.query.whole)
	grades := [len(gradeMarks)]int{}
	mask := make([]byte, (s.points+7)/8)
	for i := range s.entries {
		e := &s.entries[i]
		distance, ok := p.inScope(e)
		if !ok {
			continue
		}
		if found.distance != nil {
			found.distance[i] = distance
		}
		failed := p.failures(e)
		if failed&failQuery == 0 {
			response.UnfilteredTotal++
		}
		if failed&^failGrade == 0 && e.gradeIndex >= 0 {
			grades[e.gradeIndex]++
		}
		// A suggestion replaces the query and its own filter, keeping the rest.
		if _, ok := cities[e.cityKey]; ok && failed&^(failQuery|failCity) == 0 {
			cities[e.cityKey]++
		}
		if county := text(e.County); county != "" && failed&^(failQuery|failCounty) == 0 {
			if _, ok := counties[county]; ok {
				counties[county]++
			}
		}
		if failed != 0 {
			continue
		}
		found.selected[i] = true
		found.matches = append(found.matches, i)
		if e.point >= 0 {
			response.MappedTotal++
			mask[e.point/8] |= 1 << (e.point % 8)
		}
	}
	response.Total = len(found.matches)
	response.HiddenByFilters = response.UnfilteredTotal - response.Total
	response.Facets.Grades = gradeCounts{grades[0], grades[1], grades[2], grades[3]}
	response.MapMask = base64.StdEncoding.EncodeToString(mask)

	end := min(r.Offset+*r.Limit, response.Total)
	if r.Offset < end {
		for _, i := range s.ordered(&p, r.Filters.Sort, found, end)[r.Offset:end] {
			response.Facilities = append(response.Facilities, s.summaryAt(i, found.distance))
		}
	}
	if end < response.Total && end > r.Offset {
		response.NextOffset = &end
	}
	response.Suggestions = s.suggest(&p, found, s.cityLabels(cities), counties)
	return response
}

func (s *snapshot) summaryAt(i int, distance []float64) summary {
	item := s.entries[i].summary
	if distance != nil {
		item.DistanceMiles = &distance[i]
	}
	return item
}

// ordered returns at least the first n matches in the requested order.
func (s *snapshot) ordered(p *predicate, sorting string, found result, n int) []int {
	order := s.byName
	switch sorting {
	case "recent":
		order = s.recent
	case "score-asc":
		order = s.scoreAsc
	case "score-desc":
		order = s.scoreDesc
	case "match":
		if p.query.whole != "" {
			return s.bestMatches(p.query, found, n)
		}
	case "distance":
		matches := slices.Clone(found.matches)
		slices.SortFunc(matches, func(a, b int) int { return s.compareDistance(found.distance[a], found.distance[b], a, b) })
		return matches
	case "area":
		return s.spread(p.bounds, found.matches, n)
	}
	result := make([]int, 0, n)
	for _, i := range order {
		if found.selected[i] {
			if result = append(result, i); len(result) == n {
				break
			}
		}
	}
	return result
}

func (s *snapshot) compareDistance(x, y float64, a, b int) int {
	return cmp.Or(cmp.Compare(x, y), strings.Compare(s.entries[a].ID, s.entries[b].ID))
}

func (s *snapshot) bestMatches(q textQuery, found result, n int) []int {
	var ranked [matchRanks][]int
	for _, i := range s.byName {
		if found.selected[i] {
			rank := q.rank(&s.entries[i])
			ranked[rank] = append(ranked[rank], i)
		}
	}
	result := slices.Concat(ranked[:]...)
	return result[:min(n, len(result))]
}

// spread orders places across the visible map: a grid splits the view into cells and each
// round takes the next place nearest each cell's center, central cells first. Each page of
// the result is then listed nearest first.
func (s *snapshot) spread(bounds [][]float64, matches []int, n int) []int {
	west, south, east, north := bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]
	lonSpan, latSpan := east-west, north-south
	center := []float64{(west + east) / 2, (south + north) / 2}
	aspect := lonSpan * math.Cos(center[1]*math.Pi/180) / latSpan
	columns := int(max(1, min(spreadPage, math.Round(math.Sqrt(spreadPage*aspect)))))
	rows := max(1, spreadPage/columns)
	type place struct {
		index  int
		offset float64
	}
	type cell struct {
		offset float64
		places []place
	}
	grid := map[int]*cell{}
	cells := []*cell{}
	for _, i := range matches {
		at := s.entries[i].Coordinates
		column := min(columns-1, int((at[0]-west)/lonSpan*float64(columns)))
		row := min(rows-1, int((north-at[1])/latSpan*float64(rows)))
		middle := []float64{west + (float64(column)+0.5)*lonSpan/float64(columns), north - (float64(row)+0.5)*latSpan/float64(rows)}
		c := grid[row*columns+column]
		if c == nil {
			c = &cell{offset: miles(center, middle)}
			grid[row*columns+column] = c
			cells = append(cells, c)
		}
		c.places = append(c.places, place{i, miles(middle, at)})
	}
	slices.SortStableFunc(cells, func(a, b *cell) int { return cmp.Compare(a.offset, b.offset) })
	for _, c := range cells {
		slices.SortFunc(c.places, func(a, b place) int { return s.compareDistance(a.offset, b.offset, a.index, b.index) })
	}
	// Complete the final page so its internal order does not depend on the requested size.
	n = min(len(matches), (n+spreadPage-1)/spreadPage*spreadPage)
	result := make([]int, 0, n)
	for round := 0; len(result) < n; round++ {
		for _, c := range cells {
			if round < len(c.places) && len(result) < n {
				result = append(result, c.places[round].index)
			}
		}
	}
	for page := range slices.Chunk(result, spreadPage) {
		slices.SortFunc(page, func(a, b int) int {
			return s.compareDistance(miles(center, s.entries[a].Coordinates), miles(center, s.entries[b].Coordinates), a, b)
		})
	}
	return result
}

// areaCandidates returns zeroed counters for the cities and counties whose names start with the query.
func (s *snapshot) areaCandidates(query string) (cities, counties map[string]int) {
	cities, counties = map[string]int{}, map[string]int{}
	if query == "" {
		return cities, counties
	}
	for key := range s.cities {
		if strings.HasPrefix(key, query) {
			cities[key] = 0
		}
	}
	for _, name := range countyNames() {
		if strings.HasPrefix(strings.ToLower(name)+" county", query) {
			counties[name] = 0
		}
	}
	return cities, counties
}

func (s *snapshot) cityLabels(counts map[string]int) map[string]int {
	labelled := make(map[string]int, len(counts))
	for key, count := range counts {
		labelled[s.cities[key]] = count
	}
	return labelled
}

func largest(counts map[string]int) []placeCount {
	result := []placeCount{}
	for name, count := range counts {
		if count > 0 {
			result = append(result, placeCount{name, count})
		}
	}
	slices.SortFunc(result, func(a, b placeCount) int {
		return cmp.Or(b.Count-a.Count, strings.Compare(a.Name, b.Name))
	})
	return result[:min(2, len(result))]
}

func (s *snapshot) suggest(p *predicate, found result, cities, counties map[string]int) suggestions {
	result := suggestions{Cities: largest(cities), Counties: largest(counties), Places: []summary{}}
	if p.query.whole == "" {
		return result
	}
	limit := 6
	if len(result.Cities)+len(result.Counties) > 0 {
		limit = 4
	}
	for _, i := range s.bestMatches(p.query, found, limit) {
		result.Places = append(result.Places, s.summaryAt(i, found.distance))
	}
	return result
}

// onlyScoreBoundsNull reports whether null appears nowhere but the nullable score bounds.
// Decoding alone would silently turn any other null into a default or a zero coordinate.
func onlyScoreBoundsNull(value any) bool {
	switch value := value.(type) {
	case nil:
		return false
	case map[string]any:
		for key, item := range value {
			if item == nil && (key == "minScore" || key == "maxScore") {
				continue
			}
			if !onlyScoreBoundsNull(item) {
				return false
			}
		}
	case []any:
		return !slices.ContainsFunc(value, func(item any) bool { return !onlyScoreBoundsNull(item) })
	}
	return true
}

// readBrowse applies the same JSON and origin rules as readBoundedJSON, reporting size separately.
func readBrowse(e *core.RequestEvent, target *browseRequest) (int, string) {
	mediaType, _, err := mime.ParseMediaType(e.Request.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return http.StatusBadRequest, "invalid_request"
	}
	if origin := e.Request.Header.Get("Origin"); origin != "" {
		parsed, err := url.Parse(origin)
		if err != nil || parsed.Host != e.Request.Host {
			return http.StatusBadRequest, "invalid_request"
		}
	}
	body, err := io.ReadAll(io.LimitReader(e.Request.Body, browseBodyLimit+1))
	if len(body) > browseBodyLimit {
		return http.StatusRequestEntityTooLarge, "request_too_large"
	}
	var fields any
	if err != nil || decodeStrict(body, target) != nil || json.Unmarshal(body, &fields) != nil || !onlyScoreBoundsNull(fields) {
		return http.StatusBadRequest, "invalid_request"
	}
	if code := target.normalize(); code != "" {
		return http.StatusBadRequest, code
	}
	return http.StatusOK, ""
}

func (s *service) browse(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	var input browseRequest
	if status, code := readBrowse(e, &input); code != "" {
		return aiError(e, status, code)
	}
	ctx, cancel := snapshotContext(e)
	defer cancel()
	snap, stale, err := s.snapshots.get(ctx, false)
	if err != nil {
		return unavailable(e, err)
	}
	today := time.Now().In(georgia)
	if input.Offset > 0 && (input.Version != snap.version || input.AsOf != today.Format(time.DateOnly)) {
		return aiError(e, http.StatusConflict, "snapshot_changed")
	}
	response := snap.browse(input, today)
	response.Stale = stale
	return writeCompressedJSON(e, response)
}

func writeCompressedJSON(e *core.RequestEvent, value any) error {
	e.Response.Header().Set("Vary", "Accept-Encoding")
	if !httpencoding.AcceptsGzip(e.Request.Header.Get("Accept-Encoding")) {
		return e.JSON(http.StatusOK, value)
	}
	e.Response.Header().Set("Content-Encoding", "gzip")
	e.Response.Header().Set("Content-Type", "application/json")
	e.Response.WriteHeader(http.StatusOK)
	zw, err := gzip.NewWriterLevel(e.Response, gzip.BestSpeed)
	if err != nil {
		return err
	}
	if err := json.NewEncoder(zw).Encode(value); err != nil {
		return clientGone(e, err)
	}
	return clientGone(e, zw.Close())
}
