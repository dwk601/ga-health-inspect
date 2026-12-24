package inspection

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"hash"
	"io"
	"log/slog"
	"math"
	"os"
	"regexp"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

const (
	maxAge          = time.Hour
	checkInterval   = 30 * time.Second
	patience        = 250 * time.Millisecond
	buildsPerCall   = 2 // a joined build may predate the newest generation; the next should not
	firstBackoff    = 30 * time.Second
	maxBackoff      = 5 * time.Minute
	buildTimeout    = 10 * time.Second
	queryTimeout    = 3 * time.Second
	timestampLayout = "2006-01-02T15:04:05.000000000Z"
)

type metadata struct {
	Generation  string `json:"generation"`
	GeneratedAt string `json:"generatedAt"`
	Version     string `json:"version"`
	ETag        string `json:"etag"`
	Blob        string `json:"blob"`
}

// flight is one shared piece of source work. It has its own lifetime, so a waiter that
// leaves cannot cancel it. err may be read once done is closed.
type flight struct {
	done  chan struct{}
	err   error
	build bool
}

// snapshots owns the one active immutable snapshot and its Redis last-good copy.
//
// Two facts drive it: the generation last observed in the source, and the current snapshot.
// A request may be served as fresh only when they agree and the observation is recent enough
// for it. Otherwise get takes the one missing step, checking or building, and looks again.
// Each step has at most one flight, so requests never hold more than two source connections.
// Waiting is bounded: a request that gives up gets the complete snapshot in memory, marked
// stale because it is unconfirmed, while the flight finishes for later requests.
type snapshots struct {
	store  *store
	client *redis.Client
	prefix string
	logger *slog.Logger
	ctx    context.Context
	stop   context.CancelFunc

	mu       sync.Mutex
	current  *snapshot
	checking *flight
	building *flight

	generation string
	checkErr   error
	checkedAt  time.Time // start of the last conclusive check; zero requires a new one

	failures int
	retryAt  time.Time
}

func newSnapshots(s *store, logger *slog.Logger) *snapshots {
	environment := os.Getenv("APP_ENV")
	if environment == "" {
		environment = "default"
	}
	c := &snapshots{store: s, prefix: "gahi:" + environment + ":v4:", logger: logger}
	c.ctx, c.stop = context.WithCancel(context.Background())
	url := os.Getenv("REDIS_URL")
	if url == "" {
		return c
	}
	opts, err := redis.ParseURL(url)
	if err != nil {
		logger.Warn("Invalid REDIS_URL; inspection cache disabled")
		return c
	}
	opts.DialTimeout = 100 * time.Millisecond
	opts.ReadTimeout = time.Second
	opts.WriteTimeout = time.Second
	opts.PoolTimeout = 100 * time.Millisecond
	opts.DialerRetries = 1
	opts.MaxRetries = -1
	opts.ContextTimeoutEnabled = true
	c.client = redis.NewClient(opts)
	return c
}

func (c *snapshots) close() {
	c.stop()
	if c.client != nil {
		_ = c.client.Close()
	}
}

// get returns the snapshot to serve and whether it is stale. immediate requires the ETL
// generation to be checked after this call, however long that takes, instead of trusting a
// recent check and losing patience.
func (c *snapshots) get(ctx context.Context, immediate bool) (*snapshot, bool, error) {
	since := time.Now()
	if !immediate {
		since = since.Add(-checkInterval)
	}
	builds := 0
	var impatient <-chan time.Time // one deadline for every wait of this request
	for {
		snap, stale, next, err := c.step(since, builds)
		if err != nil {
			return c.fallback(ctx, err)
		}
		if next == nil {
			return snap, stale, nil
		}
		if snap != nil && !immediate && impatient == nil {
			impatient = time.After(patience)
		}
		select {
		case <-next.done:
			if next.err != nil {
				return c.fallback(ctx, next.err)
			}
			if next.build {
				builds++
			}
		case <-impatient:
			return snap, true, nil
		case <-ctx.Done():
			return c.fallback(ctx, ctx.Err())
		}
	}
}

// step returns the current snapshot, if any, and the flight that must finish before it can be
// confirmed; without a flight it is confirmed. An error means it cannot be confirmed now.
func (c *snapshots) step(since time.Time, builds int) (*snapshot, bool, *flight, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	backingOff := time.Now().Before(c.retryAt)
	switch {
	case c.checkedAt.Before(since):
		return c.current, false, c.checkLocked(), nil
	case c.checkErr != nil:
		return nil, false, nil, c.checkErr
	case c.current != nil && c.current.generation == c.generation:
		if time.Since(c.current.generatedAt) >= maxAge && !backingOff {
			// Same generation: refresh enrichment and geocoding behind the response.
			c.buildLocked()
		}
		return c.current, c.failures > 0, nil, nil
	case builds == buildsPerCall:
		return nil, false, nil, errors.New("inspection source keeps changing")
	case c.building == nil && backingOff:
		return nil, false, nil, errors.New("inspection refresh backing off")
	}
	return c.current, false, c.buildLocked(), nil
}

// checkLocked joins the running generation check or starts one.
func (c *snapshots) checkLocked() *flight {
	if c.checking != nil {
		return c.checking
	}
	check, before, started := &flight{done: make(chan struct{})}, c.current, time.Now()
	c.checking = check
	go func() {
		defer close(check.done)
		latest, err := "", errors.New("source unavailable")
		if c.store.pool != nil {
			ctx, cancel := context.WithTimeout(c.ctx, queryTimeout)
			latest, err = generation(ctx, c.store.pool)
			cancel()
		}
		if err != nil && c.ctx.Err() == nil {
			c.logger.Warn("Inspection source failed", "error", err)
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		c.checking, check.err = nil, err
		c.generation, c.checkErr, c.checkedAt = latest, err, started
		if c.current != before {
			// The snapshot replaced meanwhile may be newer than what this check read.
			c.checkedAt = time.Time{}
		}
	}()
	return check
}

func (c *snapshots) fallback(ctx context.Context, cause error) (*snapshot, bool, error) {
	c.mu.Lock()
	current := c.current
	c.mu.Unlock()
	if current == nil {
		// The request deadline may already have passed; the cache read has its own bound.
		current = c.load(context.WithoutCancel(ctx), &cacheRequest{cache: c}, c.prefix+"snapshot:last-good")
		if current == nil {
			return nil, false, cause
		}
		c.mu.Lock()
		if c.current == nil {
			c.current = current
		}
		current = c.current
		c.mu.Unlock()
	}
	return current, true, nil
}

// buildLocked joins the running build or starts one for the observed generation.
func (c *snapshots) buildLocked() *flight {
	if c.building != nil {
		return c.building
	}
	build, cold, target := &flight{done: make(chan struct{}), build: true}, c.current == nil, c.generation
	c.building = build
	go func() {
		ctx, cancel := context.WithTimeout(c.ctx, buildTimeout)
		defer cancel()
		request := &cacheRequest{cache: c}
		var snap *snapshot
		var blob []byte
		var err error
		if cold {
			snap = c.load(ctx, request, c.metaKey(target))
			if snap != nil && time.Since(snap.generatedAt) >= maxAge {
				snap = nil
			}
		}
		if snap == nil {
			snap, blob, err = c.store.buildSnapshot(ctx)
		}
		c.mu.Lock()
		c.building, build.err = nil, err
		if err != nil {
			c.failures++
			c.retryAt = time.Now().Add(min(firstBackoff<<min(c.failures-1, 4), maxBackoff))
			c.logger.Warn("Inspection refresh failed", "error", err)
		} else {
			c.failures, c.retryAt = 0, time.Time{}
			c.current = snap
			if snap.generation != c.generation {
				// The source moved during the build. Only a new check can tell which is newer.
				c.checkedAt = time.Time{}
			}
		}
		c.mu.Unlock()
		close(build.done)
		if blob != nil {
			c.publish(request, snap, blob)
		}
		// Return the replaced snapshot and build buffers now instead of holding them resident.
		debug.FreeOSMemory()
	}()
	return build
}

type cacheRequest struct {
	cache  *snapshots
	failed bool
}

func (r *cacheRequest) get(ctx context.Context, key string, timeout time.Duration) ([]byte, error) {
	if r.failed || r.cache.client == nil {
		return nil, errors.New("cache unavailable")
	}
	parent := ctx
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	v, err := r.cache.client.Get(ctx, key).Bytes()
	if err != nil && err != redis.Nil && parent.Err() == nil {
		r.fail(err)
	}
	return v, err
}

func (r *cacheRequest) fail(err error) {
	if !r.failed && r.cache.ctx.Err() == nil {
		r.cache.logger.Warn("Inspection cache operation failed", "error", err)
	}
	r.failed = true
}

func (c *snapshots) metaKey(generation string) string {
	return c.prefix + "etl:" + generation + ":snapshot:meta"
}

// load returns nil for anything missing, partial or corrupt.
func (c *snapshots) load(ctx context.Context, r *cacheRequest, key string) *snapshot {
	data, err := r.get(ctx, key, 100*time.Millisecond)
	if err != nil {
		return nil
	}
	var m metadata
	if json.Unmarshal(data, &m) != nil || m.Blob == "" {
		return nil
	}
	generatedAt, err := time.Parse(time.RFC3339Nano, m.GeneratedAt)
	if err != nil {
		return nil
	}
	blob, err := r.get(ctx, m.Blob, time.Second)
	if err != nil {
		return nil
	}
	snap, err := decodeSnapshot(blob, m.Generation, m.Version)
	if err != nil {
		c.logger.Warn("Invalid cached inspection snapshot", "error", err)
		return nil
	}
	snap.generatedAt = generatedAt
	return snap
}

// Publication checks both the generation and timestamp in a single Redis operation.
const publishScript = `
local incoming=cjson.decode(ARGV[1])
for _,key in ipairs(KEYS) do
 local value=redis.call('GET', key)
 if value then
  local ok, old=pcall(cjson.decode, value)
  if ok and old.generation and old.generatedAt then
   if (old.generation ~= 'none' and incoming.generation == 'none') or (old.generation ~= 'none' and incoming.generation ~= 'none' and old.generation > incoming.generation) or (old.generation == incoming.generation and old.generatedAt >= incoming.generatedAt) then return 0 end
  end
 end
end
for _,key in ipairs(KEYS) do redis.call('SET',key,ARGV[1],'EX',86400) end
return 1`

func (c *snapshots) publish(r *cacheRequest, snap *snapshot, blob []byte) {
	if r.failed || c.client == nil {
		return
	}
	m := metadata{Generation: snap.generation, GeneratedAt: snap.generatedAt.Format(timestampLayout), Version: snap.version, ETag: snap.etag, Blob: c.prefix + "etl:" + snap.generation + ":snapshot:blob:" + snap.version}
	ctx, cancel := context.WithTimeout(c.ctx, 2*time.Second)
	defer cancel()
	if err := c.client.Set(ctx, m.Blob, blob, 24*time.Hour).Err(); err != nil {
		r.fail(err)
		return
	}
	data, _ := json.Marshal(m)
	if err := c.client.Eval(ctx, publishScript, []string{c.metaKey(m.Generation), c.prefix + "snapshot:last-good"}, data).Err(); err != nil {
		r.fail(err)
	}
}

var pinPattern = regexp.MustCompile(`!3d(-?(?:[0-9]+(?:\.[0-9]+)?))!4d(-?(?:[0-9]+(?:\.[0-9]+)?))(?:[!/?&#]|$)`)

func coordinates(url *string) []float64 {
	if url == nil {
		return nil
	}
	m := pinPattern.FindStringSubmatch(*url)
	if m == nil {
		return nil
	}
	lat, e1 := strconv.ParseFloat(m[1], 64)
	lon, e2 := strconv.ParseFloat(m[2], 64)
	if e1 != nil || e2 != nil || math.Abs(lat) > 90 || math.Abs(lon) > 180 {
		return nil
	}
	return []float64{lon, lat}
}

// buildSnapshot reads one consistent view, then derives everything with the transaction closed.
func (s *store) buildSnapshot(ctx context.Context) (*snapshot, []byte, error) {
	generation, rows, err := s.readSummaries(ctx)
	if err != nil {
		return nil, nil, err
	}
	generatedAt := time.Now().UTC()
	records := make([]summary, len(rows))
	cities := map[string]string{}
	for i := range rows {
		records[i] = rows[i].summarize()
		records[i].County = countyAt(records[i].Coordinates)
		if label := records[i].City; label != nil {
			key := strings.ToLower(*label)
			if known, ok := cities[key]; !ok || !mixedCase(known) && mixedCase(*label) {
				cities[key] = *label
			}
		}
	}
	// One spelling per city, so grouping and exact selection agree.
	for i := range records {
		if records[i].City != nil {
			label := cities[strings.ToLower(*records[i].City)]
			records[i].City = &label
		}
	}
	version, blob, err := encodeSnapshot(generation, records)
	if err != nil {
		return nil, nil, err
	}
	snap, err := newSnapshot(generation, version, records)
	if err != nil {
		return nil, nil, err
	}
	snap.generatedAt = generatedAt
	return snap, blob, nil
}

func (s *store) readSummaries(ctx context.Context) (current string, result []sourceRow, err error) {
	err = s.read(ctx, func(tx pgx.Tx) error {
		if current, err = generation(ctx, tx); err != nil {
			return err
		}
		queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
		defer cancel()
		rows, err := tx.Query(queryCtx, latestSQL("", "", ""))
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (sourceRow, error) {
			var r sourceRow
			return r, row.Scan(r.targets()...)
		})
		return err
	})
	return current, result, err
}

// The canonical form is one JSON summary per line; its digest is the snapshot version.
func versionHash(generation string) hash.Hash {
	hash := sha256.New()
	_, _ = io.WriteString(hash, boundaryVersion+"\n"+generation+"\n")
	return hash
}

func digest(h hash.Hash) string { return hex.EncodeToString(h.Sum(nil)) }

func encodeSnapshot(generation string, records []summary) (string, []byte, error) {
	sum := versionHash(generation)
	var blob bytes.Buffer
	zw := gzip.NewWriter(&blob)
	encoder := json.NewEncoder(io.MultiWriter(sum, zw))
	for i := range records {
		if err := encoder.Encode(&records[i]); err != nil {
			return "", nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return "", nil, err
	}
	return digest(sum), slices.Clone(blob.Bytes()), nil
}

func decodeSnapshot(blob []byte, generation, version string) (*snapshot, error) {
	zr, err := gzip.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, err
	}
	sum := versionHash(generation)
	tee := io.TeeReader(zr, sum)
	decoder := json.NewDecoder(tee)
	records := []summary{}
	for {
		var record summary
		if err := decoder.Decode(&record); err == io.EOF {
			break
		} else if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	if _, err := io.Copy(io.Discard, tee); err != nil {
		return nil, err
	}
	if digest(sum) != version {
		return nil, errors.New("snapshot digest mismatch")
	}
	return newSnapshot(generation, version, records)
}

func unzip(blob []byte) ([]byte, error) {
	r, err := gzip.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, err
	}
	defer r.Close()
	return io.ReadAll(r)
}
