package agent

import "encoding/json"

// ChatMessage represents a single turn in the conversation sent by the client.
type ChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// ChatContext carries optional UI state from the frontend canvas.
type ChatContext struct {
	SelectedNodeID string `json:"selectedNodeId,omitempty"`
	GraphMode      string `json:"graphMode,omitempty"`
	Theme          string `json:"theme,omitempty"`
}

// ChatRequest is the request payload for POST /api/v1/agent/chat.
type ChatRequest struct {
	Messages []ChatMessage `json:"messages"`
	Context  ChatContext   `json:"context,omitempty"`
}

// EntityRef identifies a knowledge graph node referenced during an agent turn.
type EntityRef struct {
	ID             string `json:"id"`
	Type           string `json:"type"`
	Label          string `json:"label"`
	ScientificName string `json:"scientificName,omitempty"`
}

// UIAction instructs the frontend canvas/sidebar/globe to perform a synchronized update.
type UIAction struct {
	Type        string   `json:"type"`
	GraphMode   string   `json:"graphMode,omitempty"`
	NodeID      string   `json:"nodeId,omitempty"`
	NodeIDs     []string `json:"nodeIds,omitempty"`
	FocusNodeID string   `json:"focusNodeId,omitempty"`
	RegionID    string   `json:"regionId,omitempty"`
}

// StreamEvent is emitted to the SSE handler during agent execution.
type StreamEvent struct {
	Event string
	Data  any
}

type statusPayload struct {
	Phase string `json:"phase"`
	Tool  string `json:"tool,omitempty"`
	Label string `json:"label"`
}

type deltaPayload struct {
	Content string `json:"content"`
}

type donePayload struct {
	Entities []EntityRef `json:"entities"`
	Sources  []string    `json:"sources"`
}

type errorPayload struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// LLMMessage matches the OpenAI Chat Completions message object.
type LLMMessage struct {
	Role       string        `json:"role"`
	Content    string        `json:"content,omitempty"`
	ToolCallID string        `json:"tool_call_id,omitempty"`
	ToolCalls  []LLMToolCall `json:"tool_calls,omitempty"`
}

// LLMToolCall represents a function tool invocation returned by the LLM.
type LLMToolCall struct {
	ID       string              `json:"id"`
	Type     string              `json:"type"`
	Function LLMToolCallFunction `json:"function"`
}

// LLMToolCallFunction holds the called function name and JSON arguments string.
type LLMToolCallFunction struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// LLMToolDefinition describes a callable tool in OpenAI schema format.
type LLMToolDefinition struct {
	Type     string          `json:"type"`
	Function LLMFunctionSpec `json:"function"`
}

// LLMFunctionSpec defines a function name, description, and JSON Schema parameters.
type LLMFunctionSpec struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Parameters  json.RawMessage `json:"parameters"`
}

// LLMRequest captures the model call payload passed to LLMClient.
type LLMRequest struct {
	Messages []LLMMessage
	Tools    []LLMToolDefinition
}

// LLMResponse is the accumulated result of a streaming LLM completion call.
type LLMResponse struct {
	Content   string
	ToolCalls []LLMToolCall
	Usage     TokenUsage
}

// TokenUsage is reported by providers that include usage in streaming responses.
type TokenUsage struct {
	PromptTokens     int `json:"prompt_tokens"`
	CompletionTokens int `json:"completion_tokens"`
	TotalTokens      int `json:"total_tokens"`
}
