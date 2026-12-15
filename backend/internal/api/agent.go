package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/agent"
)

const maxAgentBodyBytes = 64 << 10

// AgentService describes the conversational agent endpoints required by the HTTP layer.
type AgentService interface {
	Enabled() bool
	Timeout() time.Duration
	AllowIP(ip string) bool
	Chat(ctx context.Context, req agent.ChatRequest, emit func(agent.StreamEvent) error) error
}

func registerAgent(mux *http.ServeMux, svc AgentService) {
	mux.HandleFunc("/api/v1/agent/status", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			WriteError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed")
			return
		}
		WriteData(w, http.StatusOK, map[string]bool{
			"enabled": svc != nil && svc.Enabled(),
		})
	})

	mux.HandleFunc("/api/v1/agent/chat", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			WriteError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed")
			return
		}
		if svc == nil || !svc.Enabled() {
			WriteError(w, http.StatusServiceUnavailable, "agent_disabled", "Agent service is not configured")
			return
		}
		if !svc.AllowIP(clientIP(r)) {
			WriteError(w, http.StatusTooManyRequests, "rate_limited", "请求过于频繁，请稍后再试")
			return
		}

		body, err := io.ReadAll(io.LimitReader(r.Body, maxAgentBodyBytes+1))
		if err != nil {
			WriteError(w, http.StatusBadRequest, "invalid_request", "Failed to read request body")
			return
		}
		if len(body) > maxAgentBodyBytes {
			WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "Request payload too large")
			return
		}

		var req agent.ChatRequest
		if err := json.Unmarshal(body, &req); err != nil {
			WriteError(w, http.StatusBadRequest, "invalid_request", "Invalid JSON payload")
			return
		}
		if err := agent.ValidateRequest(req); err != nil {
			WriteError(w, http.StatusBadRequest, "invalid_parameter", err.Error())
			return
		}

		flusher, ok := w.(http.Flusher)
		if !ok {
			WriteError(w, http.StatusInternalServerError, "streaming_unsupported", "Streaming is not supported")
			return
		}

		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(svc.Timeout() + 15*time.Second))

		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(http.StatusOK)
		flusher.Flush()

		emit := func(ev agent.StreamEvent) error {
			return writeSSEEvent(w, flusher, ev.Event, ev.Data)
		}

		if err := svc.Chat(r.Context(), req, emit); err != nil {
			if r.Context().Err() != nil {
				return
			}
			log.Printf("agent chat failed: %v", err)
			code := "agent_error"
			msg := "智能体暂时不可用，请稍后重试"
			if errors.Is(err, context.DeadlineExceeded) {
				code = "timeout"
				msg = "响应超时，请稍后重试"
			}
			_ = writeSSEEvent(w, flusher, "error", map[string]string{
				"code":    code,
				"message": msg,
			})
		}
	})
}

func writeSSEEvent(w io.Writer, flusher http.Flusher, event string, data any) error {
	payload, err := json.Marshal(data)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, payload); err != nil {
		return err
	}
	flusher.Flush()
	return nil
}

func clientIP(r *http.Request) string {
	if realIP := strings.TrimSpace(r.Header.Get("X-Real-IP")); realIP != "" {
		return realIP
	}
	if forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); forwarded != "" {
		first, _, _ := strings.Cut(forwarded, ",")
		if trimmed := strings.TrimSpace(first); trimmed != "" {
			return trimmed
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}
