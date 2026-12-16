package agent

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
)

func TestLimitedProviderRetriesAndBudget(t *testing.T) {
	for _, tc := range []struct {
		name, code                   string
		failCount, budget, wantCalls int
		success                      bool
	}{
		{"temporary rate limit", "1302", 2, 10, 3, true},
		{"retry bound", "1302", 4, 10, 3, false},
		{"quota is not retried", "1113", 4, 10, 1, false},
		{"retry respects daily budget", "1302", 4, 2, 2, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				calls := 0
				llm := llmFunc(func(context.Context, LLMRequest, func(string) error) (LLMResponse, error) {
					calls++
					if calls <= tc.failCount {
						return LLMResponse{}, &ProviderError{Status: 429, Code: tc.code}
					}
					return LLMResponse{Content: "ok"}, nil
				})
				gate := newAdmission(1, tc.budget, "")
				client := &meteredClient{client: llm, gate: gate, retries: 2}
				_, err := client.ChatStream(context.Background(), LLMRequest{}, nil)
				if (err == nil) != tc.success || calls != tc.wantCalls || gate.calls != tc.wantCalls {
					t.Fatalf("err=%v calls=%d reserved=%d", err, calls, gate.calls)
				}
			})
		})
	}
}

type llmFunc func(context.Context, LLMRequest, func(string) error) (LLMResponse, error)

func (f llmFunc) ChatStream(ctx context.Context, req LLMRequest, emit func(string) error) (LLMResponse, error) {
	return f(ctx, req, emit)
}

func TestProviderRetryStopsOnCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		llm := llmFunc(func(context.Context, LLMRequest, func(string) error) (LLMResponse, error) {
			calls++
			return LLMResponse{}, &ProviderError{Status: 429, Code: "1302"}
		})
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		client := &meteredClient{client: llm, gate: newAdmission(1, 10, ""), retries: 2}
		_, err := client.ChatStream(ctx, LLMRequest{}, nil)
		if !errors.Is(err, context.DeadlineExceeded) || calls != 1 {
			t.Fatalf("retry ignored cancellation: err=%v calls=%d", err, calls)
		}
	})
}

func TestAdmissionAndPersistentBudget(t *testing.T) {
	file := filepath.Join(t.TempDir(), "usage.json")
	cfg := config.Config{AgentMaxConcurrent: 1, AgentDailyModelCallLimit: 2, AgentUsageFile: file}
	s := NewService(cfg, &fakeCatalog{}, &mockLLM{})
	release, err := s.Acquire()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Acquire(); !errors.Is(err, ErrBusy) {
		t.Fatalf("expected busy, got %v", err)
	}
	release()
	release()
	if err := s.admission.reserve(); err != nil {
		t.Fatal(err)
	}
	// Simulate a process restart with the same persistent state.
	restarted := NewService(cfg, &fakeCatalog{}, &mockLLM{})
	if err := restarted.admission.reserve(); err != nil {
		t.Fatal(err)
	}
	if _, err := restarted.Acquire(); !errors.Is(err, ErrBudget) {
		t.Fatalf("expected daily limit, got %v", err)
	}
	if err := restarted.admission.reserve(); !errors.Is(err, ErrBudget) {
		t.Fatalf("budget exceeded: %v", err)
	}
}

func TestBudgetFailsClosedWhenPersistenceUnavailable(t *testing.T) {
	a := newAdmission(1, 2, filepath.Join(t.TempDir(), "missing", "usage.json"))
	if err := a.reserve(); err == nil {
		t.Fatal("must not call provider when usage cannot be persisted")
	}
}

func TestClientCompletionAndTokenLimits(t *testing.T) {
	for _, tc := range []struct {
		name, ending string
		wantErr      bool
	}{
		{"unexpected EOF", "", true},
		{"truncated", `data: {"choices":[{"delta":{},"finish_reason":"length"}]}` + "\n\n", true},
		{"normal", `data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10}}` + "\n\n", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
					return
				}
				if body["max_tokens"] != float64(512) || body["thinking"].(map[string]any)["type"] != "disabled" {
					t.Errorf("missing provider constraints")
				}
				w.Header().Set("Content-Type", "text/event-stream")
				io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\n"+tc.ending)
			}))
			defer server.Close()
			client := newOpenAIClient(server.URL, "secret", "glm-4.7-flash", time.Second)
			client.maxTokens, client.thinking = 512, "disabled"
			resp, err := client.ChatStream(context.Background(), LLMRequest{}, nil)
			if (err != nil) != tc.wantErr {
				t.Fatalf("err=%v expected error=%v", err, tc.wantErr)
			}
			if !tc.wantErr && resp.Usage.TotalTokens != 10 {
				t.Fatalf("usage not collected: %+v", resp.Usage)
			}
		})
	}
}

func TestToolCallBudgets(t *testing.T) {
	llm := &mockLLM{turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
		func(LLMRequest, func(string) error) (LLMResponse, error) {
			return LLMResponse{ToolCalls: []LLMToolCall{
				{ID: "one", Function: LLMToolCallFunction{Name: "get_catalog_stats", Arguments: "{}"}},
				{ID: "two", Function: LLMToolCallFunction{Name: "get_catalog_stats", Arguments: "{}"}},
			}}, nil
		},
	}}
	s := NewService(config.Config{AgentMaxToolCalls: 1, AgentMaxToolsPerRound: 2}, &fakeCatalog{}, llm)
	err := s.Chat(context.Background(), ChatRequest{Messages: []ChatMessage{{Role: "user", Content: "统计"}}}, func(StreamEvent) error { return nil })
	if !errors.Is(err, ErrToolLimit) {
		t.Fatalf("expected tool limit, got %v", err)
	}
	budget := &toolBudget{remaining: 0}
	ctx := context.WithValue(context.Background(), toolBudgetKey{}, budget)
	if out := s.executeTool(ctx, newTurnTracker(nil), "get_catalog_stats", "{}"); !strings.Contains(out, "limit exceeded") || !budget.exhausted {
		t.Fatalf("fallback bypassed budget: %s", out)
	}
}

func TestProviderErrorsDoNotExposeResponseBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(401)
		io.WriteString(w, "private-provider-secret")
	}))
	defer server.Close()
	_, err := newOpenAIClient(server.URL, "key", "model", time.Second).ChatStream(context.Background(), LLMRequest{}, nil)
	if err == nil || strings.Contains(err.Error(), "private-provider-secret") {
		t.Fatalf("unsafe error: %v", err)
	}
}
