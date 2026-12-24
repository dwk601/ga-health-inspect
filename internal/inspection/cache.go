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

type pendingBuild struct {
	done chan struct{}
	snap *snapshot
	err  error
}

// snapshots owns the one active immutable snapshot and its Redis last-good copy.
type snapshots struct {
	store  *store
	client *redis.Client
	prefix string
	logger *slog.Logger
	ctx    context.Context
	stop   context.CancelFunc

	mu         sync.Mutex
	current    *snapshot
	pending    *pendingBuild
	generation string
	checkErr   error
	checkedAt  time.Time
	failures   int
	retryAt    time.Time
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

// get returns the snapshot to serve and whether it is stale. immediate validates the ETL
// generation now instead of trusting a recent check.
func (c *snapshots) get(ctx context.Context, immediate bool) (*snapshot, bool, error) {
	generation, err := c.checkGeneration(ctx, immediate)
	if err != nil {
		return c.fallback(ctx, err)
	}
	c.mu.Lock()
	if current := c.current; current != nil && current.generation == generation {
		if time.Since(current.generatedAt) >= maxAge {
			// Same generation: refresh enrichment and geocoding behind the response.
			c.startLocked(generation)
		}
		stale := c.failures > 0
		c.mu.Unlock()
		return current, stale, nil
	}
	build := c.startLocked(generation)
	c.mu.Unlock()
	if build == nil {
		return c.fallback(ctx, errors.New("inspection refresh backing off"))
	}
	select {
	case <-build.done:
		if build.err != nil {
			return c.fallback(ctx, build.err)
		}
		return build.snap, false, nil
	case <-ctx.Done():
		return c.fallback(ctx, ctx.Err())
	}
}

func (c *snapshots) checkGeneration(ctx context.Context, immediate bool) (string, error) {
	c.mu.Lock()
	if !immediate && !c.checkedAt.IsZero() && time.Since(c.checkedAt) < checkInterval {
		defer c.mu.Unlock()
		return c.generation, c.checkErr
	}
	c.mu.Unlock()
	var latest string
	err := errors.New("source unavailable")
	if c.store.pool != nil {
		queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
		latest, err = generation(queryCtx, c.store.pool)
		cancel()
	}
	// A departing client says nothing about the source.
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil {
		c.logger.Warn("Inspection source failed", "error", err)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.generation, c.checkErr, c.checkedAt = latest, err, time.Now()
	return latest, err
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

// startLocked joins the running build or starts one; it returns nil while backing off.
// The build has its own lifetime, so a waiter that leaves cannot cancel it.
func (c *snapshots) startLocked(generation string) *pendingBuild {
	if c.pending != nil {
		return c.pending
	}
	if time.Now().Before(c.retryAt) {
		return nil
	}
	build := &pendingBuild{done: make(chan struct{})}
	c.pending = build
	cold := c.current == nil
	go func() {
		ctx, cancel := context.WithTimeout(c.ctx, buildTimeout)
		defer cancel()
		request := &cacheRequest{cache: c}
		var blob []byte
		if cold {
			build.snap = c.load(ctx, request, c.metaKey(generation))
			if build.snap != nil && time.Since(build.snap.generatedAt) >= maxAge {
				build.snap = nil
			}
		}
		if build.snap == nil {
			build.snap, blob, build.err = c.store.buildSnapshot(ctx)
		}
		c.mu.Lock()
		c.pending = nil
		if build.err != nil {
			c.failures++
			c.retryAt = time.Now().Add(min(firstBackoff<<min(c.failures-1, 4), maxBackoff))
			c.logger.Warn("Inspection refresh failed", "error", build.err)
		} else {
			c.failures, c.retryAt = 0, time.Time{}
			c.current = build.snap
		}
		c.mu.Unlock()
		close(build.done)
		if blob != nil {
			c.publish(request, build.snap, blob)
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

func (s *store) readSummaries(ctx context.Context) (string, []sourceRow, error) {
	if s.pool == nil {
		return "", nil, errors.New("source unavailable")
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return "", nil, err
	}
	defer tx.Rollback(context.Background())
	current, err := generation(ctx, tx)
	if err != nil {
		return "", nil, err
	}
	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := tx.Query(queryCtx, latestSQL("", "", ""))
	if err != nil {
		return "", nil, err
	}
	result, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (sourceRow, error) {
		var r sourceRow
		return r, row.Scan(r.targets()...)
	})
	if err != nil {
		return "", nil, err
	}
	return current, result, tx.Commit(ctx)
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
