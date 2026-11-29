package files

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/google/uuid"

	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/dbgen"
)

type quotaOnly int64

func (q quotaOnly) StorageQuotaBytes(context.Context) (int64, error)     { return int64(q), nil }
func (q quotaOnly) MaxUploadBytes(context.Context) (int64, error)        { return 0, nil }
func (q quotaOnly) AttachmentRetentionDays(context.Context) (int, error) { return 0, nil }

// Six inserts that would each fit on their own race for a quota with room
// for one. recordFile sums usage under the lock, so exactly one lands.
func TestRecordFileHoldsQuotaUnderConcurrency(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	owner := dbtest.NewUser(t, pool, "casey", "member")
	service := &Service{q: dbgen.New(pool), pool: pool, policy: quotaOnly(100)}

	const racers = 6
	errs := make([]error, racers)
	var wg sync.WaitGroup
	for index := range racers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			id := uuid.NewString()
			_, errs[index] = service.recordFile(ctx, dbgen.CreateFileParams{
				ID: id, Kind: string(KindAttachment), OwnerID: owner, ContentType: "text/plain",
				Size: 60, Sha256: []byte{0}, StorageKey: "attachment/" + id, Name: "f",
			})
		}()
	}
	wg.Wait()

	landed := 0
	for _, err := range errs {
		switch {
		case err == nil:
			landed++
		case !errors.Is(err, ErrStorageFull):
			t.Errorf("unexpected error: %v", err)
		}
	}
	if landed != 1 {
		t.Errorf("rows recorded = %d, want 1", landed)
	}
	usage, err := service.q.StorageUsage(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if usage.Bytes > 100 {
		t.Errorf("usage %d exceeds the quota", usage.Bytes)
	}
}

func TestInflightLimit(t *testing.T) {
	in := newInflight(2)
	for index := range 2 {
		if !in.acquire("a") {
			t.Fatalf("acquire %d should pass", index+1)
		}
	}
	if in.acquire("a") {
		t.Error("third acquire should be refused")
	}
	if !in.acquire("b") {
		t.Error("another key is independent")
	}
	in.release("a")
	if !in.acquire("a") {
		t.Error("a release frees a slot")
	}
	in.release("a")
	in.release("a")
	in.release("b")
	if len(in.byKey) != 0 {
		t.Errorf("idle keys should be dropped, have %v", in.byKey)
	}
}

// Sizes read in the largest unit that fits, so a quota of gigabytes is
// not a count of megabytes.
func TestFormatBytes(t *testing.T) {
	for size, want := range map[int64]string{
		512:           "512 B",
		12_000:        "12 kB",
		350_000_000:   "350 MB",
		999_999_999:   "1000 MB",
		1_000_000_000: "1.0 GB",
		1_500_000_000: "1.5 GB",
		5 << 30:       "5.4 GB",
	} {
		if got := FormatBytes(size); got != want {
			t.Errorf("FormatBytes(%d) = %q, want %q", size, got, want)
		}
	}
}
