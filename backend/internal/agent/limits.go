package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	ErrBusy      = errors.New("agent concurrency limit reached")
	ErrBudget    = errors.New("agent daily model call budget exhausted")
	ErrToolLimit = errors.New("agent tool call limit exceeded")
)

type toolBudgetKey struct{}
type toolBudget struct {
	remaining int
	exhausted bool
}

// One process owns this file. Persist reservations before calling the provider so
// a restart cannot reset the daily budget. Failed calls still consume a slot.
type admission struct {
	slots   chan struct{}
	mu      sync.Mutex
	limit   int
	file    string
	day     string
	calls   int
	loadErr error
}

type usageState struct {
	Day   string `json:"day"`
	Calls int    `json:"calls"`
}

func newAdmission(concurrent, limit int, file string) *admission {
	a := &admission{slots: make(chan struct{}, concurrent), limit: limit, file: file}
	if file != "" {
		data, err := os.ReadFile(file)
		if err == nil {
			var state usageState
			decodeErr := json.Unmarshal(data, &state)
			_, dayErr := time.Parse("2006-01-02", state.Day)
			if decodeErr == nil && dayErr == nil && state.Calls >= 0 {
				a.day, a.calls = state.Day, state.Calls
			} else {
				a.loadErr = errors.New("invalid agent usage state")
			}
		} else if !os.IsNotExist(err) {
			a.loadErr = errors.New("cannot read agent usage state")
		}
	}
	return a
}

func (a *admission) checkLocked() error {
	if a.loadErr != nil {
		return a.loadErr
	}
	day := time.Now().UTC().Format("2006-01-02")
	if a.day != day {
		a.day, a.calls = day, 0
	}
	if a.calls >= a.limit {
		return ErrBudget
	}
	return nil
}

func (a *admission) reserve() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := a.checkLocked(); err != nil {
		return err
	}
	if a.file != "" {
		data, _ := json.Marshal(usageState{Day: a.day, Calls: a.calls + 1})
		tmp, err := os.CreateTemp(filepath.Dir(a.file), ".usage-*")
		if err != nil {
			return errors.New("cannot persist agent usage")
		}
		defer os.Remove(tmp.Name())
		_, writeErr := tmp.Write(data)
		syncErr := tmp.Sync()
		closeErr := tmp.Close()
		if writeErr != nil || syncErr != nil || closeErr != nil {
			return errors.New("cannot persist agent usage")
		}
		if err := os.Rename(tmp.Name(), a.file); err != nil {
			return errors.New("cannot persist agent usage")
		}
	}
	a.calls++
	if a.calls == (a.limit*8+9)/10 {
		log.Printf("agent budget warning: daily_model_calls=%d limit=%d", a.calls, a.limit)
	}
	return nil
}

// Acquire rejects excess work before the HTTP handler opens its SSE response.
func (s *Service) Acquire() (func(), error) {
	s.admission.mu.Lock()
	err := s.admission.checkLocked()
	s.admission.mu.Unlock()
	if err != nil {
		return nil, err
	}
	select {
	case s.admission.slots <- struct{}{}:
		var once sync.Once
		return func() { once.Do(func() { <-s.admission.slots }) }, nil
	default:
		return nil, ErrBusy
	}
}

type meteredClient struct {
	retries int
	client  LLMClient
	gate    *admission
}

func (c *meteredClient) ChatStream(ctx context.Context, req LLMRequest, emit func(string) error) (LLMResponse, error) {
	if budget, ok := ctx.Value(toolBudgetKey{}).(*toolBudget); ok && budget.exhausted {
		return LLMResponse{}, ErrToolLimit
	}
	if err := ctx.Err(); err != nil {
		return LLMResponse{}, err
	}
	body, err := json.Marshal(req)
	if err != nil {
		return LLMResponse{}, err
	}
	if len(body) > 256<<10 {
		return LLMResponse{}, fmt.Errorf("model input exceeds 256 KiB")
	}
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return LLMResponse{}, err
		}
		if err := c.gate.reserve(); err != nil {
			return LLMResponse{}, err
		}
		start := time.Now()
		resp, err := c.client.ChatStream(ctx, req, emit)
		log.Printf("agent model call: attempt=%d duration_ms=%d success=%t prompt_tokens=%d completion_tokens=%d total_tokens=%d", attempt+1, time.Since(start).Milliseconds(), err == nil, resp.Usage.PromptTokens, resp.Usage.CompletionTokens, resp.Usage.TotalTokens)
		var providerErr *ProviderError
		if attempt >= c.retries || !errors.As(err, &providerErr) || !providerErr.Retryable() {
			return resp, err
		}
		timer := time.NewTimer(time.Duration(2<<attempt) * time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return LLMResponse{}, ctx.Err()
		case <-timer.C:
		}
	}
}
