package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/agent"
)

type stubAgentService struct {
	enabled bool
	allow   bool
	chatFn  func(context.Context, agent.ChatRequest, func(agent.StreamEvent) error) error
}

func (s *stubAgentService) Enabled() bool          { return s.enabled }
func (s *stubAgentService) Timeout() time.Duration { return 30 * time.Second }
func (s *stubAgentService) AllowIP(string) bool    { return s.allow }
func (s *stubAgentService) Chat(ctx context.Context, req agent.ChatRequest, emit func(agent.StreamEvent) error) error {
	return s.chatFn(ctx, req, emit)
}

func TestAgentStatusAndDisabledChat(t *testing.T) {
	router := NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, &stubAgentService{enabled: false, allow: true})

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/agent/status", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"enabled":false`) {
		t.Fatalf("unexpected status response: %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/agent/chat", strings.NewReader(`{"messages":[{"role":"user","content":"雪豹"}]}`))
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), `"code":"agent_disabled"`) {
		t.Fatalf("expected 503 agent_disabled, got %d %s", rec.Code, rec.Body.String())
	}
}

func TestAgentRateLimitAndValidation(t *testing.T) {
	router := NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, &stubAgentService{enabled: true, allow: false})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/agent/chat", strings.NewReader(`{"messages":[{"role":"user","content":"hi"}]}`))
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), `"code":"rate_limited"`) {
		t.Fatalf("expected 429 rate_limited, got %d %s", rec.Code, rec.Body.String())
	}

	router = NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, &stubAgentService{enabled: true, allow: true})
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/agent/chat", strings.NewReader(`{"messages":[]}`))
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"code":"invalid_parameter"`) {
		t.Fatalf("expected 400 invalid_parameter, got %d %s", rec.Code, rec.Body.String())
	}
}

func TestAgentChatSSEStreaming(t *testing.T) {
	svc := &stubAgentService{
		enabled: true,
		allow:   true,
		chatFn: func(_ context.Context, _ agent.ChatRequest, emit func(agent.StreamEvent) error) error {
			if err := emit(agent.StreamEvent{Event: "status", Data: map[string]string{"phase": "thinking", "label": "正在查询…"}}); err != nil {
				return err
			}
			if err := emit(agent.StreamEvent{Event: "action", Data: agent.UIAction{Type: "focus_node", NodeID: "mdd:1006024"}}); err != nil {
				return err
			}
			if err := emit(agent.StreamEvent{Event: "delta", Data: map[string]string{"content": "雪豹属于豹属。"}}); err != nil {
				return err
			}
			return emit(agent.StreamEvent{Event: "done", Data: map[string]any{"entities": []agent.EntityRef{{ID: "mdd:1006024", Type: "Species", Label: "雪豹"}}, "sources": []string{"MDD-2.5"}}})
		},
	}
	router := NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, svc)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/agent/chat", strings.NewReader(`{"messages":[{"role":"user","content":"介绍雪豹"}]}`))
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "text/event-stream; charset=utf-8" {
		t.Fatalf("unexpected content-type: %q", ct)
	}
	body := rec.Body.String()
	for _, needle := range []string{"event: status", "event: action", `"focus_node"`, "event: delta", "雪豹属于豹属。", "event: done", `"MDD-2.5"`} {
		if !strings.Contains(body, needle) {
			t.Fatalf("missing %q in SSE output:\n%s", needle, body)
		}
	}
}
