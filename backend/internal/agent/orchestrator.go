package agent

import (
	"context"
	"encoding/json"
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
	catalog          Catalog
	client           LLMClient
	limiter          *RateLimiter
	timeout          time.Duration
	maxToolRounds    int
	maxToolCalls     int
	maxToolsPerRound int
	admission        *admission
	rosterMu         sync.Mutex
	roster           string
	taxa             []model.Taxon
	descendants      map[string][]model.Taxon
	regions          []model.Region
}

// NewService creates an agent service. When client is nil and cfg.LLMAPIKey is empty,
// the service reports Enabled() == false while keeping the rest of the API functional.
func NewService(cfg config.Config, catalog Catalog, client LLMClient) *Service {
	if client == nil && strings.TrimSpace(cfg.LLMAPIKey) != "" {
		c := newOpenAIClient(cfg.LLMBaseURL, cfg.LLMAPIKey, cfg.LLMModel, cfg.AgentTimeout)
		c.thinking = cfg.LLMThinking
		if cfg.LLMMaxTokens > 0 {
			c.maxTokens = cfg.LLMMaxTokens
		}
		client = c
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
	if cfg.AgentMaxConcurrent <= 0 {
		cfg.AgentMaxConcurrent = 4
	}
	if cfg.AgentMaxToolCalls <= 0 {
		cfg.AgentMaxToolCalls = 12
	}
	if cfg.AgentMaxToolsPerRound <= 0 {
		cfg.AgentMaxToolsPerRound = 4
	}
	if cfg.AgentDailyModelCallLimit <= 0 {
		cfg.AgentDailyModelCallLimit = 500
	}
	gate := newAdmission(cfg.AgentMaxConcurrent, cfg.AgentDailyModelCallLimit, cfg.AgentUsageFile)
	if client != nil {
		client = &meteredClient{client: client, gate: gate, retries: cfg.LLMMaxRetries}
	}
	return &Service{
		catalog:          catalog,
		client:           client,
		limiter:          NewRateLimiter(rateLimit, time.Minute),
		timeout:          timeout,
		maxToolRounds:    maxRounds,
		maxToolCalls:     cfg.AgentMaxToolCalls,
		maxToolsPerRound: cfg.AgentMaxToolsPerRound,
		admission:        gate,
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
	turnCtx = context.WithValue(turnCtx, toolBudgetKey{}, &toolBudget{remaining: s.maxToolCalls})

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
	lastUser := req.Messages[len(req.Messages)-1].Content

	for round := 0; round <= s.maxToolRounds; round++ {
		roundTools := tools
		if round == s.maxToolRounds {
			// Final synthesis round with no more tool calls allowed.
			roundTools = nil
		}

		// Hold only a possible tool prelude. Once normal prose starts, forward
		// each provider chunk immediately, even when tools are still available.
		var pending strings.Builder
		onDelta := func(delta string) error {
			if delta == "" {
				return nil
			}
			if !streamedText && len(roundTools) > 0 {
				pending.WriteString(delta)
				if possibleToolPrelude(pending.String()) {
					return nil
				}
				delta = pending.String()
				pending.Reset()
			}
			streamedText = true
			return emit(StreamEvent{Event: "delta", Data: deltaPayload{Content: delta}})
		}

		resp, err := s.client.ChatStream(turnCtx, LLMRequest{
			Messages: messages,
			Tools:    roundTools,
		}, onDelta)
		if err != nil {
			return err
		}

		// A provider can still switch to a tool after streaming prose. Clear
		// that round before the next answer or fallback synthesis.
		resetRound := func() error {
			if !streamedText {
				return nil
			}
			streamedText = false
			return emit(StreamEvent{Event: "reset", Data: struct{}{}})
		}
		if len(resp.ToolCalls) == 0 {
			text := pending.String()
			if strings.TrimSpace(text) == "" {
				text = resp.Content
			}
			if len(roundTools) > 0 && len(executedTools) == 0 && isDeferredLookupPromise(text) {
				if records := s.autoFetchForQuery(turnCtx, lastUser, tracker, emit); len(records) > 0 {
					if err := resetRound(); err != nil {
						return err
					}
					executedTools = append(executedTools, records...)
					break
				}
			}
			// Flush a short reply or a provider response without callbacks once.
			if !streamedText && strings.TrimSpace(text) != "" {
				streamedText = true
				if err := emit(StreamEvent{Event: "delta", Data: deltaPayload{Content: text}}); err != nil {
					return err
				}
			}
			break
		}

		if err := resetRound(); err != nil {
			return err
		}
		if len(resp.ToolCalls) > s.maxToolsPerRound {
			return ErrToolLimit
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
			if turnCtx.Value(toolBudgetKey{}).(*toolBudget).exhausted {
				return ErrToolLimit
			}

			executedTools = append(executedTools, toolRecord{name: tc.Function.Name, output: output})
			messages = append(messages, LLMMessage{
				Role:       "tool",
				ToolCallID: tc.ID,
				Content:    output,
			})
		}
	}

	if !streamedText && len(executedTools) > 0 {
		if err := s.enrichRegionTools(turnCtx, tracker, &executedTools, emit); err != nil {
			return err
		}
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

	if err := s.emitAutoCanvasAction(turnCtx, lastUser, tracker, emit); err != nil {
		return err
	}
	if turnCtx.Value(toolBudgetKey{}).(*toolBudget).exhausted {
		return ErrToolLimit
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

	// 5. Default fallback: highlight matched taxa (expanding higher taxa to descendants) or show region links
	if len(taxonIDs) > 0 {
		if len(speciesIDs) == 0 {
			var genusIDs, subfamilyIDs []string
			for _, ent := range tracker.entityList() {
				switch ent.Type {
				case "Genus":
					genusIDs = append(genusIDs, ent.ID)
				case "Subfamily":
					subfamilyIDs = append(subfamilyIDs, ent.ID)
				}
			}
			expandIDs := genusIDs
			if len(expandIDs) == 0 {
				expandIDs = subfamilyIDs
			}
			if len(expandIDs) > 0 {
				seen := make(map[string]struct{}, len(taxonIDs))
				for _, id := range taxonIDs {
					seen[id] = struct{}{}
				}
				for _, parentID := range expandIDs {
					for _, desc := range s.getDescendantTaxa(ctx, parentID) {
						tracker.addTaxon(desc)
						if _, ok := seen[desc.ID]; !ok {
							seen[desc.ID] = struct{}{}
							taxonIDs = append(taxonIDs, desc.ID)
						}
					}
				}
			}
		}
		if len(taxonIDs) > 64 {
			taxonIDs = taxonIDs[:64]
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
	matched, _ := matchTaxaWithRemainder(query, taxa)
	return matched
}

func matchTaxaWithRemainder(query string, taxa []model.Taxon) ([]model.Taxon, string) {
	if strings.TrimSpace(query) == "" || len(taxa) == 0 {
		return nil, query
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
	return matched, remaining
}

func possibleToolPrelude(text string) bool {
	trimmed := strings.TrimSpace(text)
	if utf8.RuneCountInString(text) > 140 {
		return false
	}
	if trimmed == "" || isDeferredLookupPromise(trimmed) {
		return true
	}
	// A greeting or lookup cue can itself span several provider chunks.
	for _, prefix := range []string{"你好", "您好", "好的", "我来", "我去", "让我", "为您", "帮你", "帮您", "查", "正在", "请稍等", "稍等"} {
		if strings.HasPrefix(prefix, trimmed) || strings.HasPrefix(trimmed, prefix) {
			return utf8.RuneCountInString(trimmed) <= 32
		}
	}
	return false
}

func isDeferredLookupPromise(text string) bool {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || utf8.RuneCountInString(trimmed) > 140 {
		return false
	}
	for _, marker := range []string{"\n- ", "\n* ", "\n1.", "|"} {
		if strings.Contains(trimmed, marker) {
			return false
		}
	}
	for _, cue := range []string{
		"我来查", "为您查", "帮你查", "帮您查", "查一下", "查查",
		"正在查询", "请稍等", "稍等一下", "让我查", "我去查",
	} {
		if strings.Contains(trimmed, cue) {
			return true
		}
	}
	return false
}

func (s *Service) enrichRegionTools(ctx context.Context, tracker *turnTracker, records *[]toolRecord, emit func(StreamEvent) error) error {
	for _, tr := range *records {
		if tr.name == "get_region_species" || tr.name == "intersect_regions" {
			return nil
		}
	}
	var regionIDs []string
	seen := make(map[string]bool)
	for _, ent := range tracker.entityList() {
		if (ent.Type == "Country" || ent.Type == "Continent") && !seen[ent.ID] {
			seen[ent.ID] = true
			regionIDs = append(regionIDs, ent.ID)
		}
	}
	if len(regionIDs) == 1 {
		if err := emit(StreamEvent{
			Event: "status",
			Data:  statusPayload{Phase: "tool_call", Tool: "get_region_species", Label: toolStatusLabel("get_region_species")},
		}); err != nil {
			return err
		}
		args, _ := json.Marshal(map[string]any{
			"regionId":        regionIDs[0],
			"presence":        "all",
			"includeDomestic": true,
		})
		toolCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		out := s.executeTool(toolCtx, tracker, "get_region_species", string(args))
		cancel()
		*records = append(*records, toolRecord{name: "get_region_species", output: out})
	} else if len(regionIDs) >= 2 && len(regionIDs) <= 5 {
		if err := emit(StreamEvent{
			Event: "status",
			Data:  statusPayload{Phase: "tool_call", Tool: "intersect_regions", Label: toolStatusLabel("intersect_regions")},
		}); err != nil {
			return err
		}
		args, _ := json.Marshal(map[string]any{
			"regionIds": regionIDs,
			"presence":  "all",
		})
		toolCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		out := s.executeTool(toolCtx, tracker, "intersect_regions", string(args))
		cancel()
		*records = append(*records, toolRecord{name: "intersect_regions", output: out})
	}
	return nil
}

func (s *Service) getRegions(ctx context.Context) []model.Region {
	s.rosterMu.Lock()
	cached := s.regions
	s.rosterMu.Unlock()
	if len(cached) > 0 {
		return cached
	}
	if s.catalog == nil {
		return nil
	}
	var all []model.Region
	seen := make(map[string]bool)
	for page := 1; page <= 5; page++ {
		listCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		list, err := s.catalog.ListRegions(listCtx, model.RegionFilter{Page: page, PageSize: 100})
		cancel()
		if err != nil || len(list.Items) == 0 {
			break
		}
		for _, r := range list.Items {
			if !seen[r.ID] {
				seen[r.ID] = true
				all = append(all, r)
			}
		}
		if list.Page.Total > 0 && int64(len(all)) >= list.Page.Total {
			break
		}
		if list.Page.Total == 0 && len(list.Items) < 100 {
			break
		}
	}
	if len(all) > 0 {
		s.rosterMu.Lock()
		s.regions = all
		s.rosterMu.Unlock()
	}
	return all
}

func (s *Service) matchRegionsInQuery(ctx context.Context, query string) []model.Region {
	if strings.TrimSpace(query) == "" {
		return nil
	}
	items := s.getRegions(ctx)
	if len(items) == 0 {
		return nil
	}
	type candidate struct {
		region model.Region
		term   string
	}
	var candidates []candidate
	for _, r := range items {
		terms := []string{r.DisplayName}
		if r.NameZh != nil {
			terms = append(terms, *r.NameZh)
		}
		if r.NameEn != nil {
			terms = append(terms, *r.NameEn)
		}
		seenTerm := map[string]bool{}
		for _, raw := range terms {
			norm := strings.ToLower(strings.TrimSpace(raw))
			if norm == "" || seenTerm[norm] || utf8.RuneCountInString(norm) < 2 {
				continue
			}
			// Avoid short ASCII fragments false-matching inside unrelated English words.
			if len(norm) == utf8.RuneCountInString(norm) && len(norm) < 4 {
				continue
			}
			seenTerm[norm] = true
			candidates = append(candidates, candidate{region: r, term: norm})
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		if len(candidates[i].term) != len(candidates[j].term) {
			return len(candidates[i].term) > len(candidates[j].term)
		}
		return candidates[i].region.ID < candidates[j].region.ID
	})

	remaining := strings.ToLower(query)
	var matched []model.Region
	seenID := map[string]bool{}
	for _, c := range candidates {
		if seenID[c.region.ID] {
			continue
		}
		if idx := strings.Index(remaining, c.term); idx >= 0 {
			seenID[c.region.ID] = true
			matched = append(matched, c.region)
			mask := strings.Repeat(" ", len(c.term))
			remaining = remaining[:idx] + mask + remaining[idx+len(c.term):]
		}
	}
	return matched
}

func (s *Service) fetchTaxonRecord(ctx context.Context, tracker *turnTracker, t model.Taxon, emit func(StreamEvent) error) toolRecord {
	if t.Rank == "species" {
		_ = emit(StreamEvent{
			Event: "status",
			Data:  statusPayload{Phase: "tool_call", Tool: "get_species_detail", Label: toolStatusLabel("get_species_detail")},
		})
		args, _ := json.Marshal(map[string]any{"speciesId": t.ID})
		toolCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		out := s.executeTool(toolCtx, tracker, "get_species_detail", string(args))
		cancel()
		return toolRecord{name: "get_species_detail", output: out}
	}
	_ = emit(StreamEvent{
		Event: "status",
		Data:  statusPayload{Phase: "tool_call", Tool: "get_taxon_detail", Label: toolStatusLabel("get_taxon_detail")},
	})
	args, _ := json.Marshal(map[string]any{"taxonId": t.ID, "includeMembers": true})
	toolCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	out := s.executeTool(toolCtx, tracker, "get_taxon_detail", string(args))
	cancel()
	return toolRecord{name: "get_taxon_detail", output: out}
}

func (s *Service) autoFetchForQuery(ctx context.Context, query string, tracker *turnTracker, emit func(StreamEvent) error) []toolRecord {
	var records []toolRecord
	taxa, remaining := matchTaxaWithRemainder(query, s.getTaxonomyNodes(ctx))

	if regions := s.matchRegionsInQuery(ctx, remaining); len(regions) > 0 {
		if len(regions) == 1 {
			_ = emit(StreamEvent{
				Event: "status",
				Data:  statusPayload{Phase: "tool_call", Tool: "get_region_species", Label: toolStatusLabel("get_region_species")},
			})
			args, _ := json.Marshal(map[string]any{
				"regionId":        regions[0].ID,
				"presence":        "all",
				"includeDomestic": true,
			})
			toolCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			out := s.executeTool(toolCtx, tracker, "get_region_species", string(args))
			cancel()
			records = append(records, toolRecord{name: "get_region_species", output: out})
		} else if len(regions) <= 5 {
			ids := make([]string, 0, len(regions))
			for _, r := range regions {
				ids = append(ids, r.ID)
			}
			_ = emit(StreamEvent{
				Event: "status",
				Data:  statusPayload{Phase: "tool_call", Tool: "intersect_regions", Label: toolStatusLabel("intersect_regions")},
			})
			args, _ := json.Marshal(map[string]any{
				"regionIds": ids,
				"presence":  "all",
			})
			toolCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			out := s.executeTool(toolCtx, tracker, "intersect_regions", string(args))
			cancel()
			records = append(records, toolRecord{name: "intersect_regions", output: out})
		}
		if len(records) > 0 {
			if len(taxa) > 0 {
				records = append(records, s.fetchTaxonRecord(ctx, tracker, taxa[0], emit))
			}
			return records
		}
	}

	for i, t := range taxa {
		if i >= 2 {
			break
		}
		records = append(records, s.fetchTaxonRecord(ctx, tracker, t, emit))
	}
	return records
}
