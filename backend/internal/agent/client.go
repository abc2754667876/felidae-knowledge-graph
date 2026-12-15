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
	baseURL    string
	apiKey     string
	model      string
	httpClient *http.Client
}

func newOpenAIClient(baseURL, apiKey, model string, timeout time.Duration) *openAIClient {
	return &openAIClient{
		baseURL: strings.TrimRight(baseURL, "/"),
		apiKey:  apiKey,
		model:   model,
		httpClient: &http.Client{
			Timeout: timeout,
		},
	}
}

type openAIRequest struct {
	Model      string              `json:"model"`
	Messages   []LLMMessage        `json:"messages"`
	Tools      []LLMToolDefinition `json:"tools,omitempty"`
	ToolChoice string              `json:"tool_choice,omitempty"`
	Stream     bool                `json:"stream"`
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
		Model:    c.model,
		Messages: req.Messages,
		Stream:   true,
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
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return LLMResponse{}, fmt.Errorf("llm returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(snippet)))
	}

	var result LLMResponse
	var contentBuf strings.Builder
	toolCalls := make(map[int]*LLMToolCall)

	reader := bufio.NewReaderSize(resp.Body, 64*1024)
	for {
		line, err := reader.ReadString('\n')
		if err != nil && !errors.Is(err, io.EOF) {
			return LLMResponse{}, fmt.Errorf("read llm stream: %w", err)
		}
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "data:") {
			data := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
			if data == "[DONE]" {
				break
			}
			if data != "" {
				var chunk openAIStreamChunk
				if unmarshalErr := json.Unmarshal([]byte(data), &chunk); unmarshalErr != nil {
					return LLMResponse{}, fmt.Errorf("decode llm chunk: %w", unmarshalErr)
				}
				if chunk.Error != nil && chunk.Error.Message != "" {
					return LLMResponse{}, fmt.Errorf("llm stream error: %s", chunk.Error.Message)
				}
				for _, choice := range chunk.Choices {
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
		if errors.Is(err, io.EOF) {
			break
		}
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
