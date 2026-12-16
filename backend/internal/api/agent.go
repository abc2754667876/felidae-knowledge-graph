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
	"sync"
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

		if gate, ok := svc.(interface{ Acquire() (func(), error) }); ok {
			release, err := gate.Acquire()
			if err != nil {
				code, message := agentError(err)
				w.Header().Set("Retry-After", "30")
				status := http.StatusServiceUnavailable
				if errors.Is(err, agent.ErrBudget) {
					status = http.StatusTooManyRequests
				}
				WriteError(w, status, code, message)
				return
			}
			defer release()
		}
		start := time.Now()
		defer func() { log.Printf("agent turn: duration_ms=%d", time.Since(start).Milliseconds()) }()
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

		ctx, cancel := context.WithTimeout(r.Context(), svc.Timeout())
		defer cancel()
		var writeMu sync.Mutex
		emit := func(ev agent.StreamEvent) error {
			writeMu.Lock()
			defer writeMu.Unlock()
			return writeSSEEvent(w, flusher, ev.Event, ev.Data)
		}
		heartbeatDone := make(chan struct{})
		go func() {
			defer close(heartbeatDone)
			ticker := time.NewTicker(15 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					writeMu.Lock()
					_, err := io.WriteString(w, ": heartbeat\n\n")
					if err == nil {
						flusher.Flush()
					}
					writeMu.Unlock()
					if err != nil {
						cancel()
						return
					}
				}
			}
		}()
		defer func() { cancel(); <-heartbeatDone }()
		if err := svc.Chat(ctx, req, emit); err != nil {
			if r.Context().Err() != nil {
				return
			}
			log.Printf("agent chat failed: %v", err)
			code, msg := agentError(err)
			_ = emit(agent.StreamEvent{Event: "error", Data: map[string]string{
				"code":    code,
				"message": msg,
			}})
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

func agentError(err error) (string, string) {
	var providerErr *agent.ProviderError
	if errors.As(err, &providerErr) && providerErr.Retryable() {
		return "provider_rate_limited", "模型服务繁忙，请稍后重试"
	}

	switch {
	case errors.Is(err, agent.ErrBusy):
		return "agent_busy", "当前咨询人数较多，请稍后重试"
	case errors.Is(err, agent.ErrBudget):
		return "budget_exhausted", "今日智能问答额度已用完，请明日再试"
	case errors.Is(err, agent.ErrToolLimit):
		return "tool_limit", "查询过于复杂，请缩小问题范围后重试"
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout", "响应超时，请稍后重试"
	case errors.Is(err, io.ErrUnexpectedEOF):
		return "stream_interrupted", "回答连接中断，请重试"
	default:
		return "agent_error", "智能体暂时不可用，请稍后重试"
	}
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	// Only the local Nginx may assert the client IP. Ignore user-supplied
	// forwarding headers on direct connections to the backend.
	if peer := net.ParseIP(host); peer != nil && peer.IsLoopback() {
		if realIP := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Real-IP"))); realIP != nil {
			return realIP.String()
		}
	}
	return host
}
