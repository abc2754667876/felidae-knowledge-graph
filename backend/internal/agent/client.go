package agent

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
)

// LLMClient streams chat completions from an LLM provider.
type LLMClient interface {
	ChatStream(ctx context.Context, req LLMRequest, onDelta func(string) error) (LLMResponse, error)
}

type openAIClient struct {
	thinking   string
	baseURL    string
	apiKey     string
	model      string
	maxTokens  int
	httpClient *http.Client
}

func newOpenAIClient(baseURL, apiKey, model string, timeout time.Duration) *openAIClient {
	return &openAIClient{
		maxTokens: 2048,
		baseURL:   strings.TrimRight(baseURL, "/"),
		apiKey:    apiKey,
		model:     model,
		httpClient: &http.Client{
			Timeout: timeout,
		},
	}
}

type openAIRequest struct {
	Thinking      map[string]string   `json:"thinking,omitempty"`
	Model         string              `json:"model"`
	Messages      []LLMMessage        `json:"messages"`
	Tools         []LLMToolDefinition `json:"tools,omitempty"`
	ToolChoice    string              `json:"tool_choice,omitempty"`
	MaxTokens     int                 `json:"max_tokens"`
	StreamOptions map[string]bool     `json:"stream_options"`
	Stream        bool                `json:"stream"`
}

type openAIStreamDelta struct {
	Content   string `json:"content"`
	ToolCalls []struct {
		Index    int    `json:"index"`
		ID       string `json:"id"`
		Type     string `json:"type"`
		Function struct {
			Name      string `json:"name"`
			Arguments string `json:"arguments"`
		} `json:"function"`
	} `json:"tool_calls"`
}

type openAIStreamChunk struct {
	Usage   TokenUsage `json:"usage"`
	Choices []struct {
		Delta        json.RawMessage `json:"delta"`
		FinishReason string          `json:"finish_reason"`
	} `json:"choices"`
	Error *struct {
		Message string `json:"message"`
		Type    string `json:"type"`
	} `json:"error"`
}

func (c *openAIClient) ChatStream(ctx context.Context, req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
	payload := openAIRequest{
		Model:         c.model,
		Messages:      req.Messages,
		Stream:        true,
		MaxTokens:     c.maxTokens,
		StreamOptions: map[string]bool{"include_usage": true},
	}
	if c.thinking != "" {
		payload.Thinking = map[string]string{"type": c.thinking}
	}
	if len(req.Tools) > 0 {
		payload.Tools = req.Tools
		payload.ToolChoice = "auto"
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return LLMResponse{}, fmt.Errorf("encode llm request: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return LLMResponse{}, fmt.Errorf("build llm request: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("Authorization", "Bearer "+c.apiKey)

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return LLMResponse{}, fmt.Errorf("llm request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var payload struct {
			Error struct {
				Code json.RawMessage `json:"code"`
			} `json:"error"`
		}
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		_ = json.Unmarshal(data, &payload)
		var code string
		if json.Unmarshal(payload.Error.Code, &code) != nil {
			code = string(payload.Error.Code)
		}
		if len(code) > 64 {
			code = ""
		}
		for _, r := range code {
			if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-') {
				code = ""
				break
			}
		}
		return LLMResponse{}, &ProviderError{Status: resp.StatusCode, Code: code}
	}

	var result LLMResponse
	var contentBuf strings.Builder
	toolCalls := make(map[int]*LLMToolCall)

	finished := false
	streamBytes := 0
	reader := bufio.NewScanner(resp.Body)
	reader.Buffer(make([]byte, 64*1024), 256*1024)
	for reader.Scan() {
		streamBytes += len(reader.Bytes())
		if streamBytes > 2<<20 {
			return LLMResponse{}, errors.New("llm stream exceeds size limit")
		}
		trimmed := strings.TrimSpace(reader.Text())
		if strings.HasPrefix(trimmed, "data:") {
			data := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
			if data == "[DONE]" {
				finished = true
				break
			}
			if data != "" {
				var chunk openAIStreamChunk
				if unmarshalErr := json.Unmarshal([]byte(data), &chunk); unmarshalErr != nil {
					return LLMResponse{}, fmt.Errorf("decode llm chunk: %w", unmarshalErr)
				}
				if chunk.Error != nil && chunk.Error.Message != "" {
					return LLMResponse{}, errors.New("llm stream error")
				}
				if chunk.Usage.TotalTokens > 0 {
					result.Usage = chunk.Usage
				}
				for _, choice := range chunk.Choices {
					switch choice.FinishReason {
					case "stop", "tool_calls":
						finished = true
					case "":
					default:
						return LLMResponse{}, fmt.Errorf("llm generation incomplete: %s", choice.FinishReason)
					}
					rawDelta := bytes.TrimSpace(choice.Delta)
					if len(rawDelta) == 0 || rawDelta[0] != '{' {
						continue
					}
					var delta openAIStreamDelta
					if unmarshalErr := json.Unmarshal(rawDelta, &delta); unmarshalErr != nil {
						return LLMResponse{}, fmt.Errorf("decode llm delta: %w", unmarshalErr)
					}
					if delta.Content != "" {
						contentBuf.WriteString(delta.Content)
						if onDelta != nil {
							if cbErr := onDelta(delta.Content); cbErr != nil {
								return LLMResponse{}, cbErr
							}
						}
					}
					for _, tc := range delta.ToolCalls {
						entry, ok := toolCalls[tc.Index]
						if !ok {
							entry = &LLMToolCall{Type: "function"}
							toolCalls[tc.Index] = entry
						}
						if tc.ID != "" {
							entry.ID = tc.ID
						}
						if tc.Type != "" {
							entry.Type = tc.Type
						}
						if tc.Function.Name != "" {
							entry.Function.Name += tc.Function.Name
						}
						if tc.Function.Arguments != "" {
							entry.Function.Arguments += tc.Function.Arguments
						}
					}
				}
			}
		}
	}

	if err := reader.Err(); err != nil {
		return LLMResponse{}, fmt.Errorf("read llm stream: %w", err)
	}
	if !finished {
		return LLMResponse{}, io.ErrUnexpectedEOF
	}
	result.Content = contentBuf.String()
	if len(toolCalls) > 0 {
		indices := make([]int, 0, len(toolCalls))
		for idx := range toolCalls {
			indices = append(indices, idx)
		}
		sort.Ints(indices)
		result.ToolCalls = make([]LLMToolCall, 0, len(indices))
		for _, idx := range indices {
			call := *toolCalls[idx]
			if call.ID == "" {
				call.ID = fmt.Sprintf("call_%d", idx)
			}
			result.ToolCalls = append(result.ToolCalls, call)
		}
	}
	return result, nil
}

// ProviderError contains only a status and a bounded identifier, never the raw body.
type ProviderError struct {
	Status int
	Code   string
}

func (e *ProviderError) Error() string {
	return fmt.Sprintf("llm returned HTTP %d (code=%s)", e.Status, e.Code)
}
func (e *ProviderError) Retryable() bool {
	// Retry only HTTP rejections before streaming starts. Quota/auth errors and
	// broken streams are never replayed automatically.
	return e.Status == 429 && (e.Code == "1302" || e.Code == "1303" || e.Code == "1305" || e.Code == "rate_limit_exceeded")
}
