package agent

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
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
	taxa          []model.Taxon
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

type toolRecord struct {
	name   string
	output string
}

func (s *Service) synthesizeFromTools(
	ctx context.Context,
	systemMsg LLMMessage,
	userHistory []ChatMessage,
	executedTools []toolRecord,
	emit func(StreamEvent) error,
) (bool, error) {
	var okRecords []toolRecord
	var errRecords []toolRecord
	for _, tr := range executedTools {
		if tr.name == "control_canvas" {
			continue
		}
		if strings.HasPrefix(strings.TrimSpace(tr.output), `{"error":`) {
			errRecords = append(errRecords, tr)
		} else {
			okRecords = append(okRecords, tr)
		}
	}
	records := okRecords
	if len(records) == 0 {
		records = errRecords
	}
	if len(records) == 0 {
		return false, nil
	}

	var summary strings.Builder
	summary.WriteString("以下是刚从猫科知识图谱工具查询到的真实数据，请严格基于这些数据直接用自然中文回答上面的问题（可使用 Markdown 表格或要点；不要在回答中输出任何 JSON 代码块、tool_call 或 control_canvas 指令）：\n\n")
	for _, tr := range records {
		summary.WriteString("### 工具 ")
		summary.WriteString(tr.name)
		summary.WriteString(" 返回：\n")
		summary.WriteString(tr.output)
		summary.WriteString("\n\n")
	}

	if err := emit(StreamEvent{
		Event: "status",
		Data:  statusPayload{Phase: "synthesizing", Label: "正在整理图谱结果…"},
	}); err != nil {
		return false, err
	}

	fallbackMessages := make([]LLMMessage, 0, 2+len(userHistory))
	fallbackMessages = append(fallbackMessages, systemMsg)
	for _, m := range userHistory {
		fallbackMessages = append(fallbackMessages, LLMMessage{
			Role:    m.Role,
			Content: strings.TrimSpace(m.Content),
		})
	}
	fallbackMessages = append(fallbackMessages, LLMMessage{
		Role:    "user",
		Content: summary.String(),
	})

	var streamed bool
	resp, err := s.client.ChatStream(ctx, LLMRequest{
		Messages: fallbackMessages,
	}, func(delta string) error {
		streamed = true
		return emit(StreamEvent{
			Event: "delta",
			Data:  deltaPayload{Content: delta},
		})
	})
	if err != nil {
		return false, err
	}
	if !streamed && strings.TrimSpace(resp.Content) != "" {
		streamed = true
		if err := emit(StreamEvent{
			Event: "delta",
			Data:  deltaPayload{Content: resp.Content},
		}); err != nil {
			return false, err
		}
	}
	return streamed, nil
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
	var executedTools []toolRecord
	seenCalls := make(map[string]bool)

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
			break
		}

		allDuplicate := true
		for _, tc := range resp.ToolCalls {
			key := tc.Function.Name + ":" + strings.TrimSpace(tc.Function.Arguments)
			if !seenCalls[key] {
				allDuplicate = false
				break
			}
		}
		if allDuplicate {
			break
		}

		messages = append(messages, LLMMessage{
			Role:      "assistant",
			Content:   resp.Content,
			ToolCalls: resp.ToolCalls,
		})

		for _, tc := range resp.ToolCalls {
			key := tc.Function.Name + ":" + strings.TrimSpace(tc.Function.Arguments)
			seenCalls[key] = true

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

	if !streamedText && len(executedTools) > 0 {
		// Some OpenAI-compatible proxies ignore role:"tool" messages on follow-up turns.
		// Retry once with a plain user summary of tool outputs so the model can synthesize.
		ok, err := s.synthesizeFromTools(turnCtx, messages[0], req.Messages, executedTools, emit)
		if err != nil {
			return err
		}
		streamedText = ok
	}

	if !streamedText {
		if tracker.canvasControlled {
			streamedText = true
			if err := emit(StreamEvent{
				Event: "delta",
				Data:  deltaPayload{Content: "已为你同步更新图谱视图。"},
			}); err != nil {
				return err
			}
		} else {
			return emit(StreamEvent{
				Event: "error",
				Data:  errorPayload{Code: "empty_response", Message: "模型未返回有效文本，请重试或切换更稳定的模型"},
			})
		}
	}

	lastUser := req.Messages[len(req.Messages)-1].Content
	if err := s.emitAutoCanvasAction(turnCtx, lastUser, tracker, emit); err != nil {
		return err
	}
	return emit(StreamEvent{
		Event: "done",
		Data: donePayload{
			Entities: tracker.entityList(),
			Sources:  tracker.sourceList(),
		},
	})
}

func (s *Service) emitAutoCanvasAction(ctx context.Context, userQuery string, tracker *turnTracker, emit func(StreamEvent) error) error {
	if tracker.canvasControlled {
		return nil
	}

	var taxonIDs []string
	var speciesIDs []string
	var regionIDs []string
	collectFromTracker := func() {
		taxonIDs = nil
		speciesIDs = nil
		regionIDs = nil
		for _, ent := range tracker.entityList() {
			switch ent.Type {
			case "Species":
				taxonIDs = append(taxonIDs, ent.ID)
				speciesIDs = append(speciesIDs, ent.ID)
			case "Genus", "Subfamily", "Family":
				taxonIDs = append(taxonIDs, ent.ID)
			case "Country", "Continent":
				regionIDs = append(regionIDs, ent.ID)
			}
		}
	}
	collectFromTracker()

	if len(taxonIDs) == 0 && len(regionIDs) == 0 {
		matched := matchTaxaInQuery(userQuery, s.getTaxonomyNodes(ctx))
		if len(matched) > 0 {
			for _, t := range matched {
				tracker.addTaxon(t)
			}
			tracker.addSource(model.TaxonomyVersion)
			collectFromTracker()
		}
	}

	lowerQ := strings.ToLower(userQuery)
	containsAny := func(terms ...string) bool {
		for _, term := range terms {
			if strings.Contains(lowerQ, term) {
				return true
			}
		}
		return false
	}

	// 1. 3D Globe intent
	if containsAny("地球", "globe") {
		var nodeID string
		if len(taxonIDs) > 0 {
			nodeID = taxonIDs[0]
		}
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:   "open_globe",
				NodeID: nodeID,
			},
		})
	}

	// 2. Species comparison intent (2..4 species)
	if containsAny("对比", "比较", "区别") && len(speciesIDs) >= 2 {
		ids := speciesIDs
		if len(ids) > 4 {
			ids = ids[:4]
		}
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:    "open_comparison",
				NodeIDs: ids,
			},
		})
	}

	// 3. Relationship / path exploration intent (2+ taxa/species)
	if containsAny("亲戚", "关系", "路径", "共同祖先") && len(taxonIDs) >= 2 {
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:    "open_path",
				NodeIDs: taxonIDs,
			},
		})
	}

	// 4. Graph mode switching intent
	switch {
	case containsAny("保护图谱", "保护状态", "保护等级", "濒危", "极危", "易危"):
		var highlight []string
		if len(speciesIDs) > 0 {
			highlight = speciesIDs
		}
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:      "switch_graph",
				GraphMode: "conservation",
				NodeIDs:   highlight,
			},
		})
	case containsAny("地理图谱"):
		act := UIAction{Type: "switch_graph", GraphMode: "geography"}
		if len(speciesIDs) == 1 {
			act.NodeID = speciesIDs[0]
		} else if len(regionIDs) == 1 {
			act.RegionID = regionIDs[0]
		}
		return emit(StreamEvent{Event: "action", Data: act})
	case len(speciesIDs) == 1 && containsAny("分布", "在哪里", "哪儿", "哪些国家", "哪些地区", "栖息地"):
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:      "switch_graph",
				GraphMode: "geography",
				NodeID:    speciesIDs[0],
			},
		})
	case containsAny("关联图谱"):
		return emit(StreamEvent{
			Event: "action",
			Data:  UIAction{Type: "switch_graph", GraphMode: "association"},
		})
	case containsAny("分类图谱"):
		return emit(StreamEvent{
			Event: "action",
			Data:  UIAction{Type: "switch_graph", GraphMode: "taxonomy"},
		})
	}

	// 5. Default fallback: highlight matched taxa or show region links
	if len(taxonIDs) > 0 {
		if len(taxonIDs) > 20 {
			taxonIDs = taxonIDs[:20]
		}
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:    "highlight_nodes",
				NodeIDs: taxonIDs,
			},
		})
	}
	if len(regionIDs) == 1 {
		return emit(StreamEvent{
			Event: "action",
			Data: UIAction{
				Type:     "show_region",
				RegionID: regionIDs[0],
			},
		})
	}
	return nil
}

func matchTaxaInQuery(query string, taxa []model.Taxon) []model.Taxon {
	if strings.TrimSpace(query) == "" || len(taxa) == 0 {
		return nil
	}
	type candidate struct {
		taxon model.Taxon
		term  string
	}
	var candidates []candidate
	for _, t := range taxa {
		terms := []string{t.DisplayName, t.ScientificName}
		if t.NameZh != nil {
			terms = append(terms, *t.NameZh)
		}
		seenTerm := map[string]bool{}
		for _, raw := range terms {
			norm := strings.ToLower(strings.TrimSpace(raw))
			if norm == "" || seenTerm[norm] {
				continue
			}
			seenTerm[norm] = true
			candidates = append(candidates, candidate{taxon: t, term: norm})
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		if len(candidates[i].term) != len(candidates[j].term) {
			return len(candidates[i].term) > len(candidates[j].term)
		}
		return candidates[i].taxon.ID < candidates[j].taxon.ID
	})

	remaining := strings.ToLower(query)
	matched := make([]model.Taxon, 0, 4)
	seenID := map[string]bool{}
	hasSpecific := false

	for _, c := range candidates {
		if seenID[c.taxon.ID] {
			continue
		}
		if idx := strings.Index(remaining, c.term); idx >= 0 {
			seenID[c.taxon.ID] = true
			matched = append(matched, c.taxon)
			if c.taxon.Rank != "family" {
				hasSpecific = true
			}
			mask := strings.Repeat(" ", len(c.term))
			remaining = remaining[:idx] + mask + remaining[idx+len(c.term):]
		}
	}

	if hasSpecific {
		filtered := matched[:0]
		for _, t := range matched {
			if t.Rank != "family" {
				filtered = append(filtered, t)
			}
		}
		matched = filtered
	}
	return matched
}
