package inspection

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"math"
	"slices"
	"sync"
)

// ga-counties.json.gz holds the 159 Georgia counties from the US Census Bureau 2024 county
// cartographic boundary file, 1:500,000 (public domain):
// https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_county_500k.zip
// sha256 da4051717caec55c75e3748c3608c2a3dbde8d1ff401bbaf4f952e3c3fb63ef1.
// Entries are FIPS-sorted [geoid, name, rings]; each ring alternates longitude/latitude
// integer deltas in units of 1e-5 degrees.
//
//go:embed ga-counties.json.gz
var countyData []byte

const (
	boundaryVersion = "census2024-500k"
	countyScale     = 1e5
)

type box struct{ west, south, east, north float64 }

func (b box) contains(x, y float64) bool {
	return x >= b.west && x <= b.east && y >= b.south && y <= b.north
}

type ring struct {
	box    box
	points [][2]float64
}

type county struct {
	name  string
	box   box
	rings []ring
}

var loadCounties = sync.OnceValue(func() []county {
	data, err := unzip(countyData)
	var entries [][3]json.RawMessage
	if err == nil {
		err = json.NewDecoder(bytes.NewReader(data)).Decode(&entries)
	}
	if err != nil {
		panic("embedded county boundaries: " + err.Error())
	}
	counties := make([]county, len(entries))
	for i, entry := range entries {
		var deltas [][]float64
		if err := json.Unmarshal(entry[1], &counties[i].name); err != nil {
			panic("embedded county boundaries: " + err.Error())
		}
		if err := json.Unmarshal(entry[2], &deltas); err != nil {
			panic("embedded county boundaries: " + err.Error())
		}
		counties[i].box = box{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
		for _, flat := range deltas {
			r := ring{box: box{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}, points: make([][2]float64, len(flat)/2)}
			x, y := 0.0, 0.0
			for j := range r.points {
				x, y = x+flat[2*j], y+flat[2*j+1]
				r.points[j] = [2]float64{x, y}
				r.box = box{min(r.box.west, x), min(r.box.south, y), max(r.box.east, x), max(r.box.north, y)}
			}
			c := &counties[i]
			c.box = box{min(c.box.west, r.box.west), min(c.box.south, r.box.south), max(c.box.east, r.box.east), max(c.box.north, r.box.north)}
			c.rings = append(c.rings, r)
		}
	}
	return counties
})

var countyNames = sync.OnceValue(func() []string {
	names := []string{}
	for _, c := range loadCounties() {
		names = append(names, c.name)
	}
	slices.Sort(names)
	return names
})

// covers applies the even-odd rule across all rings, so holes and islands need no special case.
// A point exactly on an edge is covered.
func (c county) covers(x, y float64) bool {
	inside := false
	for _, r := range c.rings {
		if !r.box.contains(x, y) {
			continue
		}
		previous := r.points[len(r.points)-1]
		for _, next := range r.points {
			ax, ay, bx, by := previous[0], previous[1], next[0], next[1]
			previous = next
			cross := (bx-ax)*(y-ay) - (by-ay)*(x-ax)
			if math.Abs(cross) < 1e-4 && x >= min(ax, bx) && x <= max(ax, bx) && y >= min(ay, by) && y <= max(ay, by) {
				return true
			}
			if (ay > y) != (by > y) && x < ax+(y-ay)*(bx-ax)/(by-ay) {
				inside = !inside
			}
		}
	}
	return inside
}

// countyAt returns nil outside Georgia; the first match in FIPS order wins on shared edges.
func countyAt(coordinates []float64) *string {
	if len(coordinates) != 2 {
		return nil
	}
	x, y := coordinates[0]*countyScale, coordinates[1]*countyScale
	counties := loadCounties()
	for i := range counties {
		if counties[i].box.contains(x, y) && counties[i].covers(x, y) {
			return &counties[i].name
		}
	}
	return nil
}
