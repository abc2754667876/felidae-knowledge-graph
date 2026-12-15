package agent

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
)

var (
	ErrDisabled       = errors.New("agent is not configured")
	ErrInvalidRequest = errors.New("invalid chat request")
)

// Service orchestrates multi-round LLM tool calling over the Felidae catalog.
type Service struct {
	catalog       Catalog
	client        LLMClient
	limiter       *RateLimiter
	timeout       time.Duration
	maxToolRounds int
	rosterMu      sync.Mutex
	roster        string
}

// NewService creates an agent service. When client is nil and cfg.LLMAPIKey is empty,
// the service reports Enabled() == false while keeping the rest of the API functional.
func NewService(cfg config.Config, catalog Catalog, client LLMClient) *Service {
	if client == nil && strings.TrimSpace(cfg.LLMAPIKey) != "" {
		client = newOpenAIClient(cfg.LLMBaseURL, cfg.LLMAPIKey, cfg.LLMModel, cfg.AgentTimeout)
	}
	timeout := cfg.AgentTimeout
	if timeout <= 0 {
		timeout = 90 * time.Second
	}
	maxRounds := cfg.AgentMaxToolRounds
	if maxRounds <= 0 {
		maxRounds = 4
	}
	rateLimit := cfg.AgentRateLimitPerMin
	if rateLimit <= 0 {
		rateLimit = 10
	}
	return &Service{
		catalog:       catalog,
		client:        client,
		limiter:       NewRateLimiter(rateLimit, time.Minute),
		timeout:       timeout,
		maxToolRounds: maxRounds,
	}
}

// Enabled reports whether an LLM client is available.
func (s *Service) Enabled() bool {
	return s != nil && s.client != nil && s.catalog != nil
}

// Timeout returns the configured turn timeout.
func (s *Service) Timeout() time.Duration {
	if s == nil || s.timeout <= 0 {
		return 90 * time.Second
	}
	return s.timeout
}

// AllowIP checks whether the given client IP may initiate a chat turn.
func (s *Service) AllowIP(ip string) bool {
	if s == nil || s.limiter == nil {
		return true
	}
	return s.limiter.Allow(ip)
}

// Validate checks incoming chat messages before opening an SSE stream.
func ValidateRequest(req ChatRequest) error {
	if len(req.Messages) == 0 || len(req.Messages) > 10 {
		return fmt.Errorf("%w: messages must contain 1 to 10 entries", ErrInvalidRequest)
	}
	for i, msg := range req.Messages {
		if msg.Role != "user" && msg.Role != "assistant" {
			return fmt.Errorf("%w: unsupported message role at index %d", ErrInvalidRequest, i)
		}
		if strings.TrimSpace(msg.Content) == "" {
			return fmt.Errorf("%w: empty message at index %d", ErrInvalidRequest, i)
		}
		maxRunes := 2000
		if msg.Role == "assistant" {
			maxRunes = 8000
		}
		if utf8.RuneCountInString(msg.Content) > maxRunes {
			return fmt.Errorf("%w: message too long at index %d", ErrInvalidRequest, i)
		}
	}
	if req.Messages[len(req.Messages)-1].Role != "user" {
		return fmt.Errorf("%w: last message must be from user", ErrInvalidRequest)
	}
	if utf8.RuneCountInString(req.Context.SelectedNodeID) > 200 {
		return fmt.Errorf("%w: invalid selectedNodeId", ErrInvalidRequest)
	}
	return nil
}

// Chat executes one conversational turn with bounded tool-calling rounds and streams events via emit.
func (s *Service) Chat(ctx context.Context, req ChatRequest, emit func(StreamEvent) error) error {
	if !s.Enabled() {
		return ErrDisabled
	}
	if err := ValidateRequest(req); err != nil {
		return err
	}

	turnCtx, cancel := context.WithTimeout(ctx, s.Timeout())
	defer cancel()

	roster := s.getTaxonomyRoster(turnCtx)
	messages := make([]LLMMessage, 0, 1+len(req.Messages))
	messages = append(messages, LLMMessage{
		Role:    "system",
		Content: buildSystemPrompt(roster, req.Context),
	})
	for _, m := range req.Messages {
		messages = append(messages, LLMMessage{
			Role:    m.Role,
			Content: strings.TrimSpace(m.Content),
		})
	}

	tools := toolDefinitions()
	tracker := newTurnTracker(emit)

	if err := emit(StreamEvent{
		Event: "status",
		Data:  statusPayload{Phase: "thinking", Label: "正在理解问题…"},
	}); err != nil {
		return err
	}

	var streamedText bool
	type toolRecord struct {
		name   string
		output string
	}
	var executedTools []toolRecord

	for round := 0; round <= s.maxToolRounds; round++ {
		roundTools := tools
		if round == s.maxToolRounds {
			// Final synthesis round with no more tool calls allowed.
			roundTools = nil
		}

		resp, err := s.client.ChatStream(turnCtx, LLMRequest{
			Messages: messages,
			Tools:    roundTools,
		}, func(delta string) error {
			streamedText = true
			return emit(StreamEvent{
				Event: "delta",
				Data:  deltaPayload{Content: delta},
			})
		})
		if err != nil {
			return err
		}

		if len(resp.ToolCalls) == 0 {
			if !streamedText && strings.TrimSpace(resp.Content) != "" {
				streamedText = true
				if err := emit(StreamEvent{
					Event: "delta",
					Data:  deltaPayload{Content: resp.Content},
				}); err != nil {
					return err
				}
			}
			if !streamedText && len(executedTools) > 0 {
				// Some OpenAI-compatible proxies ignore role:"tool" messages on follow-up turns.
				// Retry once with a plain user summary of tool outputs so the model can synthesize.
				if err := emit(StreamEvent{
					Event: "status",
					Data:  statusPayload{Phase: "synthesizing", Label: "正在整理图谱结果…"},
				}); err != nil {
					return err
				}
				var summary strings.Builder
				summary.WriteString("以下是刚从猫科知识图谱工具查询到的真实数据，请严格基于这些数据用简洁中文回答上面的问题（如有对比可使用 Markdown 表格）：\n\n")
				for _, tr := range executedTools {
					if tr.name == "control_canvas" {
						continue
					}
					summary.WriteString("### 工具 ")
					summary.WriteString(tr.name)
					summary.WriteString(" 返回：\n")
					summary.WriteString(tr.output)
					summary.WriteString("\n\n")
				}
				fallbackMessages := make([]LLMMessage, 0, 2+len(req.Messages))
				fallbackMessages = append(fallbackMessages, messages[0])
				for _, m := range req.Messages {
					fallbackMessages = append(fallbackMessages, LLMMessage{
						Role:    m.Role,
						Content: strings.TrimSpace(m.Content),
					})
				}
				fallbackMessages = append(fallbackMessages, LLMMessage{
					Role:    "user",
					Content: summary.String(),
				})
				fbResp, fbErr := s.client.ChatStream(turnCtx, LLMRequest{
					Messages: fallbackMessages,
				}, func(delta string) error {
					streamedText = true
					return emit(StreamEvent{
						Event: "delta",
						Data:  deltaPayload{Content: delta},
					})
				})
				if fbErr != nil {
					return fbErr
				}
				if !streamedText && strings.TrimSpace(fbResp.Content) != "" {
					streamedText = true
					if err := emit(StreamEvent{
						Event: "delta",
						Data:  deltaPayload{Content: fbResp.Content},
					}); err != nil {
						return err
					}
				}
			}
			if !streamedText {
				return emit(StreamEvent{
					Event: "error",
					Data:  errorPayload{Code: "empty_response", Message: "模型未返回有效文本，请重试或切换更稳定的模型"},
				})
			}
			return emit(StreamEvent{
				Event: "done",
				Data: donePayload{
					Entities: tracker.entityList(),
					Sources:  tracker.sourceList(),
				},
			})
		}

		messages = append(messages, LLMMessage{
			Role:      "assistant",
			Content:   resp.Content,
			ToolCalls: resp.ToolCalls,
		})

		for _, tc := range resp.ToolCalls {
			if err := emit(StreamEvent{
				Event: "status",
				Data: statusPayload{
					Phase: "tool_call",
					Tool:  tc.Function.Name,
					Label: toolStatusLabel(tc.Function.Name),
				},
			}); err != nil {
				return err
			}
			toolCtx, toolCancel := context.WithTimeout(turnCtx, 5*time.Second)
			output := s.executeTool(toolCtx, tracker, tc.Function.Name, tc.Function.Arguments)
			toolCancel()

			executedTools = append(executedTools, toolRecord{name: tc.Function.Name, output: output})
			messages = append(messages, LLMMessage{
				Role:       "tool",
				ToolCallID: tc.ID,
				Content:    output,
			})
		}
	}

	if !streamedText {
		return emit(StreamEvent{
			Event: "error",
			Data:  errorPayload{Code: "empty_response", Message: "模型未返回有效文本，请重试或切换更稳定的模型"},
		})
	}

	return emit(StreamEvent{
		Event: "done",
		Data: donePayload{
			Entities: tracker.entityList(),
			Sources:  tracker.sourceList(),
		},
	})
}
