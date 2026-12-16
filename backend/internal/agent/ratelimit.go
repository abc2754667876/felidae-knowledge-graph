package agent

import (
	"sync"
	"time"
)

// RateLimiter enforces a per-IP sliding window limit in memory.
type RateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	now     func() time.Time
	buckets map[string][]time.Time
}

// NewRateLimiter creates a sliding-window limiter allowing up to limit requests per window per IP.
func NewRateLimiter(limit int, window time.Duration) *RateLimiter {
	return &RateLimiter{
		limit:   limit,
		window:  window,
		now:     time.Now,
		buckets: make(map[string][]time.Time),
	}
}

// Allow reports whether ip is permitted to make a request now.
func (r *RateLimiter) Allow(ip string) bool {
	if r == nil || r.limit <= 0 {
		return true
	}
	if ip == "" {
		ip = "unknown"
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now()
	cutoff := now.Add(-r.window)

	// Periodically prune expired keys when the map grows.
	if len(r.buckets) > 256 {
		for k, times := range r.buckets {
			if len(times) == 0 || !times[len(times)-1].After(cutoff) {
				delete(r.buckets, k)
			}
		}
	}

	entries := r.buckets[ip]
	kept := entries[:0]
	for _, ts := range entries {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= r.limit {
		r.buckets[ip] = kept
		return false
	}
	r.buckets[ip] = append(kept, now)
	return true
}
