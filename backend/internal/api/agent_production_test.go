package api

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/agent"
)

type blockedAgentService struct {
	*stubAgentService
	err error
}

func (s *blockedAgentService) Acquire() (func(), error) { return nil, s.err }

func TestAgentRejectsOverloadBeforeOpeningSSE(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{agent.ErrBusy, 503, "agent_busy"},
		{agent.ErrBudget, 429, "budget_exhausted"},
	} {
		svc := &blockedAgentService{stubAgentService: &stubAgentService{enabled: true, allow: true}, err: tc.err}
		router := NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, svc)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("POST", "/api/v1/agent/chat", strings.NewReader(`{"messages":[{"role":"user","content":"hello"}]}`)))
		if rec.Code != tc.status || !strings.Contains(rec.Body.String(), tc.code) || rec.Header().Get("Retry-After") == "" || strings.Contains(rec.Header().Get("Content-Type"), "event-stream") {
			t.Fatalf("unexpected admission response: %d %s", rec.Code, rec.Body.String())
		}
	}
}

func TestAgentStreamErrorsAreLocalized(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code string
	}{
		{context.DeadlineExceeded, "timeout"},
		{agent.ErrToolLimit, "tool_limit"},
		{errors.New("private provider detail"), "agent_error"},
	} {
		svc := &stubAgentService{enabled: true, allow: true, chatFn: func(context.Context, agent.ChatRequest, func(agent.StreamEvent) error) error { return tc.err }}
		router := NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, svc)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("POST", "/api/v1/agent/chat", strings.NewReader(`{"messages":[{"role":"user","content":"hello"}]}`)))
		if !strings.Contains(rec.Body.String(), tc.code) || strings.Contains(rec.Body.String(), "private provider detail") {
			t.Fatalf("unsafe stream error: %s", rec.Body.String())
		}
	}
}

func TestClientIPTrustsOnlyLocalProxy(t *testing.T) {
	for _, tc := range []struct{ peer, header, want string }{
		{"203.0.113.1:1234", "198.51.100.5", "203.0.113.1"},
		{"127.0.0.1:1234", "198.51.100.5", "198.51.100.5"},
		{"[::1]:1234", "198.51.100.5", "198.51.100.5"},
		{"127.0.0.1:1234", "invalid", "127.0.0.1"},
	} {
		req := httptest.NewRequest("POST", "/api/v1/agent/chat", nil)
		req.RemoteAddr = tc.peer
		req.Header.Set("X-Real-IP", tc.header)
		req.Header.Set("X-Forwarded-For", "192.0.2.20")
		if got := clientIP(req); got != tc.want {
			t.Errorf("peer=%s got=%s want=%s", tc.peer, got, tc.want)
		}
	}
}

func TestAgentHeartbeatWhileProviderIsIdle(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		svc := &stubAgentService{enabled: true, allow: true, chatFn: func(ctx context.Context, req agent.ChatRequest, emit func(agent.StreamEvent) error) error {
			time.Sleep(16 * time.Second)
			return emit(agent.StreamEvent{Event: "done", Data: map[string]any{}})
		}}
		router := NewRouterWithAgent(func(context.Context) error { return nil }, time.Second, nil, svc)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("POST", "/api/v1/agent/chat", strings.NewReader(`{"messages":[{"role":"user","content":"hello"}]}`)))
		if !strings.Contains(rec.Body.String(), ": heartbeat\n\n") || !strings.Contains(rec.Body.String(), "event: done") {
			t.Fatalf("missing heartbeat or completion: %s", rec.Body.String())
		}
	})
}
