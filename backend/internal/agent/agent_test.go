package agent

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }

type fakeCatalog struct{}

func (f *fakeCatalog) Taxonomy(context.Context) (model.Taxonomy, error) {
	felidae := &model.TaxonomyNode{
		Taxon: model.Taxon{ID: "taxon:family:felidae", Rank: "family", ScientificName: "Felidae", NameZh: strPtr("猫科"), DisplayName: "猫科"},
		Children: []*model.TaxonomyNode{
			{
				Taxon: model.Taxon{ID: "taxon:subfamily:pantherinae", Rank: "subfamily", ScientificName: "Pantherinae", NameZh: strPtr("豹亚科"), DisplayName: "豹亚科"},
				Children: []*model.TaxonomyNode{
					{
						Taxon: model.Taxon{ID: "taxon:genus:panthera", Rank: "genus", ScientificName: "Panthera", NameZh: strPtr("豹属"), DisplayName: "豹属"},
						Children: []*model.TaxonomyNode{
							{Taxon: model.Taxon{ID: "mdd:1006024", Rank: "species", ScientificName: "Panthera uncia", NameZh: strPtr("雪豹"), DisplayName: "雪豹"}},
							{Taxon: model.Taxon{ID: "mdd:1006023", Rank: "species", ScientificName: "Panthera tigris", NameZh: strPtr("虎"), DisplayName: "虎"}},
						},
					},
				},
			},
			{
				Taxon: model.Taxon{ID: "taxon:subfamily:felinae", Rank: "subfamily", ScientificName: "Felinae", NameZh: strPtr("猫亚科"), DisplayName: "猫亚科"},
				Children: []*model.TaxonomyNode{
					{
						Taxon: model.Taxon{ID: "taxon:genus:felis", Rank: "genus", ScientificName: "Felis", NameZh: strPtr("猫属"), DisplayName: "猫属"},
						Children: []*model.TaxonomyNode{
							{Taxon: model.Taxon{ID: "mdd:1006000", Rank: "species", ScientificName: "Felis catus", NameZh: strPtr("家猫"), DisplayName: "家猫"}},
						},
					},
				},
			},
		},
	}
	return model.Taxonomy{TaxonomyVersion: model.TaxonomyVersion, Items: []*model.TaxonomyNode{felidae}}, nil
}

func (f *fakeCatalog) ListSpecies(_ context.Context, filter model.SpeciesFilter) (model.SpeciesList, error) {
	all := []model.Species{
		{Taxon: model.Taxon{ID: "mdd:1006024", Rank: "species", ScientificName: "Panthera uncia", NameZh: strPtr("雪豹"), DisplayName: "雪豹"}, IsDomestic: boolPtr(false)},
		{Taxon: model.Taxon{ID: "mdd:1006023", Rank: "species", ScientificName: "Panthera tigris", NameZh: strPtr("虎"), DisplayName: "虎"}, IsDomestic: boolPtr(false)},
		{Taxon: model.Taxon{ID: "mdd:1006000", Rank: "species", ScientificName: "Felis catus", NameZh: strPtr("家猫"), DisplayName: "家猫"}, IsDomestic: boolPtr(true)},
	}
	var out []model.Species
	q := strings.ToLower(filter.Q)
	for _, sp := range all {
		if q == "" || strings.Contains(strings.ToLower(sp.DisplayName), q) || strings.Contains(strings.ToLower(sp.ScientificName), q) {
			out = append(out, sp)
		}
	}
	return model.SpeciesList{Items: out, Page: model.Page{Number: 1, Size: 50, Total: int64(len(out))}}, nil
}

func (f *fakeCatalog) Species(_ context.Context, id string) (model.SpeciesDetail, error) {
	switch id {
	case "mdd:1006024":
		return model.SpeciesDetail{
			Species:         model.Species{Taxon: model.Taxon{ID: id, Rank: "species", ScientificName: "Panthera uncia", NameZh: strPtr("雪豹"), DisplayName: "雪豹"}, IsDomestic: boolPtr(false)},
			TaxonomyVersion: model.TaxonomyVersion,
			TaxonomyPath: []model.Taxon{
				{ID: "taxon:family:felidae", Rank: "family", ScientificName: "Felidae", DisplayName: "猫科"},
				{ID: "taxon:subfamily:pantherinae", Rank: "subfamily", ScientificName: "Pantherinae", DisplayName: "豹亚科"},
				{ID: "taxon:genus:panthera", Rank: "genus", ScientificName: "Panthera", DisplayName: "豹属"},
			},
		}, nil
	case "mdd:1006023":
		return model.SpeciesDetail{
			Species:         model.Species{Taxon: model.Taxon{ID: id, Rank: "species", ScientificName: "Panthera tigris", NameZh: strPtr("虎"), DisplayName: "虎"}, IsDomestic: boolPtr(false)},
			TaxonomyVersion: model.TaxonomyVersion,
			TaxonomyPath: []model.Taxon{
				{ID: "taxon:family:felidae", Rank: "family", ScientificName: "Felidae", DisplayName: "猫科"},
				{ID: "taxon:subfamily:pantherinae", Rank: "subfamily", ScientificName: "Pantherinae", DisplayName: "豹亚科"},
				{ID: "taxon:genus:panthera", Rank: "genus", ScientificName: "Panthera", DisplayName: "豹属"},
			},
		}, nil
	default:
		return model.SpeciesDetail{}, errors.New("not found")
	}
}

func (f *fakeCatalog) Taxon(context.Context, string) (model.TaxonDetail, error) {
	return model.TaxonDetail{}, nil
}
func (f *fakeCatalog) TaxonStats(context.Context, string, model.SidebarFilter) (model.TaxonStatistics, error) {
	return model.TaxonStatistics{}, nil
}
func (f *fakeCatalog) TaxonSpecies(context.Context, string, model.SidebarFilter) (model.TaxonMemberList, error) {
	return model.TaxonMemberList{}, nil
}
func (f *fakeCatalog) TaxonRegions(context.Context, string, model.SidebarFilter) (model.TaxonRegionList, error) {
	return model.TaxonRegionList{}, nil
}
func (f *fakeCatalog) ListRegions(_ context.Context, filter model.RegionFilter) (model.RegionList, error) {
	all := []model.Region{
		{ID: "region:country:CN", Kind: "country", DisplayName: "中国", NameZh: strPtr("中国"), NameEn: strPtr("China"), ISO2: strPtr("CN")},
		{ID: "region:country:IN", Kind: "country", DisplayName: "印度", NameZh: strPtr("印度"), NameEn: strPtr("India"), ISO2: strPtr("IN")},
	}
	q := strings.ToLower(strings.TrimSpace(filter.Q))
	if q == "" {
		return model.RegionList{Items: all}, nil
	}
	var out []model.Region
	for _, r := range all {
		if strings.Contains(strings.ToLower(r.DisplayName), q) ||
			(r.NameZh != nil && strings.Contains(strings.ToLower(*r.NameZh), q)) ||
			(r.NameEn != nil && strings.Contains(strings.ToLower(*r.NameEn), q)) ||
			(r.ISO2 != nil && strings.ToLower(*r.ISO2) == q) {
			out = append(out, r)
		}
	}
	return model.RegionList{Items: out}, nil
}
func (f *fakeCatalog) Region(_ context.Context, id string) (model.Region, error) {
	switch id {
	case "region:country:CN":
		return model.Region{ID: id, Kind: "country", DisplayName: "中国", ISO2: strPtr("CN")}, nil
	case "region:country:IN":
		return model.Region{ID: id, Kind: "country", DisplayName: "印度", ISO2: strPtr("IN")}, nil
	default:
		return model.Region{}, errors.New("not found")
	}
}
func (f *fakeCatalog) RegionSpecies(_ context.Context, id string, filter model.SpeciesFilter) (model.SpeciesList, error) {
	snowLeopard := model.Species{Taxon: model.Taxon{ID: "mdd:1006024", Rank: "species", ScientificName: "Panthera uncia", NameZh: strPtr("雪豹"), DisplayName: "雪豹"}}
	tiger := model.Species{Taxon: model.Taxon{ID: "mdd:1006023", Rank: "species", ScientificName: "Panthera tigris", NameZh: strPtr("虎"), DisplayName: "虎"}}
	domestic := model.Species{Taxon: model.Taxon{ID: "mdd:1006000", Rank: "species", ScientificName: "Felis catus", NameZh: strPtr("家猫"), DisplayName: "家猫"}}
	if filter.Presence == "uncertain" {
		if id == "region:country:IN" {
			return model.SpeciesList{Items: []model.Species{snowLeopard}}, nil
		}
		return model.SpeciesList{}, nil
	}
	if id == "region:country:CN" {
		return model.SpeciesList{Items: []model.Species{snowLeopard, tiger, domestic}}, nil
	}
	if id == "region:country:IN" {
		return model.SpeciesList{Items: []model.Species{tiger}}, nil
	}
	return model.SpeciesList{}, nil
}
func (f *fakeCatalog) SpeciesRegions(_ context.Context, id string, _ model.RegionFilter) (model.DistributionList, error) {
	cn := model.Region{ID: "region:country:CN", Kind: "country", DisplayName: "中国"}
	in := model.Region{ID: "region:country:IN", Kind: "country", DisplayName: "印度"}
	if id == "mdd:1006024" {
		return model.DistributionList{Items: []model.Distribution{
			{Region: cn, PresenceQualifier: "reported"},
			{Region: in, PresenceQualifier: "uncertain"},
		}}, nil
	}
	return model.DistributionList{Items: []model.Distribution{
		{Region: cn, PresenceQualifier: "reported"},
		{Region: in, PresenceQualifier: "reported"},
	}}, nil
}
func (f *fakeCatalog) ReportedStatus(_ context.Context, id string) (model.SpeciesReportedStatus, error) {
	code := "VU"
	if id == "mdd:1006023" {
		code = "EN"
	}
	return model.SpeciesReportedStatus{
		SpeciesID:      id,
		ReportedStatus: &model.ReportedStatus{Code: &code},
	}, nil
}
func (f *fakeCatalog) SpeciesEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error) {
	return model.EvidenceList{}, nil
}
func (f *fakeCatalog) Stats(context.Context) (model.Statistics, error) {
	return model.Statistics{
		TaxonomyVersion: model.TaxonomyVersion,
		Counts:          model.StatisticsCounts{Species: 46, Genera: 14, Subfamilies: 2, Families: 1},
	}, nil
}

type mockLLM struct {
	turns []func(LLMRequest, func(string) error) (LLMResponse, error)
	step  int
}

func (m *mockLLM) ChatStream(_ context.Context, req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
	if m.step >= len(m.turns) {
		return LLMResponse{}, errors.New("unexpected llm turn")
	}
	fn := m.turns[m.step]
	m.step++
	return fn(req, onDelta)
}

func TestServiceChatToolLoopAndActions(t *testing.T) {
	var events []StreamEvent
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(req LLMRequest, _ func(string) error) (LLMResponse, error) {
				if !strings.Contains(req.Messages[0].Content, "mdd:1006024 | 雪豹") {
					t.Fatalf("expected taxonomy roster in system prompt, got: %s", req.Messages[0].Content)
				}
				return LLMResponse{
					ToolCalls: []LLMToolCall{
						{
							ID:       "tc_1",
							Type:     "function",
							Function: LLMToolCallFunction{Name: "find_taxonomy_relation", Arguments: `{"entityIdA":"mdd:1006024","entityIdB":"mdd:1006000"}`},
						},
						{
							ID:       "tc_2",
							Type:     "function",
							Function: LLMToolCallFunction{Name: "control_canvas", Arguments: `{"action":"highlight_nodes","nodeIds":["mdd:1006024","mdd:1006000"],"focusNodeId":"taxon:family:felidae"}`},
						},
					},
				}, nil
			},
			func(req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				// Confirm tool output included LCA.
				lastTool := req.Messages[len(req.Messages)-2].Content
				if !strings.Contains(lastTool, "taxon:family:felidae") {
					t.Fatalf("expected LCA felidae in tool output, got %s", lastTool)
				}
				_ = onDelta("雪豹和家猫")
				if last := events[len(events)-1]; last.Event != "delta" || last.Data.(deltaPayload).Content != "雪豹和家猫" {
					t.Fatalf("first chunk was not forwarded before the next model chunk: %+v", last)
				}
				_ = onDelta("同属猫科。")
				return LLMResponse{Content: "雪豹和家猫同属猫科。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
	if !svc.Enabled() {
		t.Fatal("expected service with mock LLM to be enabled")
	}

	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "雪豹和家猫是什么关系？"}},
	}, func(ev StreamEvent) error {
		events = append(events, ev)
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}

	var actionCount int
	var sawDone bool
	var text strings.Builder
	for _, ev := range events {
		switch ev.Event {
		case "delta":
			text.WriteString(ev.Data.(deltaPayload).Content)
		case "action":
			actionCount++
			act := ev.Data.(UIAction)
			if act.Type != "highlight_nodes" || len(act.NodeIDs) != 2 {
				t.Fatalf("unexpected UIAction: %+v", act)
			}
		case "done":
			sawDone = true
			done := ev.Data.(donePayload)
			if len(done.Entities) < 3 {
				t.Fatalf("expected collected entities, got %+v", done.Entities)
			}
		}
	}
	if actionCount != 1 || !sawDone || text.String() != "雪豹和家猫同属猫科。" {
		t.Fatalf("unexpected stream summary: actionCount=%d done=%v text=%q", actionCount, sawDone, text.String())
	}
}

func TestIntersectRegionsAndCompareSpecies(t *testing.T) {
	svc := NewService(config.Config{}, &fakeCatalog{}, &mockLLM{})
	tracker := newTurnTracker(nil)

	rawIntersect := svc.executeTool(context.Background(), tracker, "intersect_regions", `{"regionIds":["region:country:CN","region:country:IN"],"presence":"all"}`)
	var inter struct {
		SharedCount   int `json:"sharedCount"`
		SharedSpecies []struct {
			Species            model.Species     `json:"species"`
			PresenceByRegionID map[string]string `json:"presenceByRegionId"`
		} `json:"sharedSpecies"`
	}
	if err := json.Unmarshal([]byte(rawIntersect), &inter); err != nil {
		t.Fatal(err)
	}
	if inter.SharedCount != 2 {
		t.Fatalf("expected 2 shared species (tiger + snow leopard), got %d (%s)", inter.SharedCount, rawIntersect)
	}

	rawCompare := svc.executeTool(context.Background(), tracker, "compare_species", `{"speciesIds":["mdd:1006024","mdd:1006023"]}`)
	if !strings.Contains(rawCompare, `"sharedReportedRegions"`) || !strings.Contains(rawCompare, `"CN"`) && !strings.Contains(rawCompare, `"中国"`) {
		t.Fatalf("expected shared reported region China, got %s", rawCompare)
	}
}

func TestRateLimiterAndDisabledState(t *testing.T) {
	disabled := NewService(config.Config{}, &fakeCatalog{}, nil)
	if disabled.Enabled() {
		t.Fatal("expected empty LLMAPIKey to disable service")
	}
	if err := disabled.Chat(context.Background(), ChatRequest{Messages: []ChatMessage{{Role: "user", Content: "hi"}}}, func(StreamEvent) error { return nil }); !errors.Is(err, ErrDisabled) {
		t.Fatalf("expected ErrDisabled, got %v", err)
	}

	now := time.Unix(1000, 0)
	rl := NewRateLimiter(2, time.Minute)
	rl.now = func() time.Time { return now }
	if !rl.Allow("1.2.3.4") || !rl.Allow("1.2.3.4") {
		t.Fatal("expected first two requests to pass")
	}
	if rl.Allow("1.2.3.4") {
		t.Fatal("expected third request within window to be blocked")
	}
	now = now.Add(61 * time.Second)
	if !rl.Allow("1.2.3.4") {
		t.Fatal("expected request after window expiry to pass")
	}
}

func TestOpenAIClientHandlesArrayDeltaChunk(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		_, _ = w.Write([]byte(strings.Join([]string{
			`data: {"choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}`,
			``,
			`data: {"choices":[{"index":0,"delta":{"content":"你好"},"finish_reason":null}]}`,
			``,
			`data: {"choices":[{"index":0,"delta":[],"finish_reason":"stop"}]}`,
			``,
			`data: [DONE]`,
			``,
		}, "\n")))
	}))
	defer srv.Close()

	client := newOpenAIClient(srv.URL, "local-steering", "free-ai", 5*time.Second)
	var streamed strings.Builder
	resp, err := client.ChatStream(context.Background(), LLMRequest{
		Messages: []LLMMessage{{Role: "user", Content: "hi"}},
	}, func(delta string) error {
		streamed.WriteString(delta)
		return nil
	})
	if err != nil {
		t.Fatalf("ChatStream failed: %v", err)
	}
	if streamed.String() != "你好" || resp.Content != "你好" {
		t.Fatalf("unexpected streamed/content: %q / %q", streamed.String(), resp.Content)
	}
}

func TestEmptyAfterToolCallFallback(t *testing.T) {
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(_ LLMRequest, _ func(string) error) (LLMResponse, error) {
				return LLMResponse{
					ToolCalls: []LLMToolCall{{
						ID:       "tc_cmp",
						Type:     "function",
						Function: LLMToolCallFunction{Name: "compare_species", Arguments: `{"speciesIds":["mdd:1006024","mdd:1006023"]}`},
					}},
				}, nil
			},
			func(_ LLMRequest, _ func(string) error) (LLMResponse, error) {
				// Simulate a provider returning empty content on role:"tool" turn.
				return LLMResponse{}, nil
			},
			func(req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				for _, m := range req.Messages {
					if m.Role == "tool" {
						t.Fatalf("fallback request should not contain role:tool messages")
					}
				}
				_ = onDelta("雪豹与虎均为豹属物种。")
				return LLMResponse{Content: "雪豹与虎均为豹属物种。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
	var text strings.Builder
	var sawDone bool
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "对比雪豹和虎"}},
	}, func(ev StreamEvent) error {
		if ev.Event == "delta" {
			text.WriteString(ev.Data.(deltaPayload).Content)
		}
		if ev.Event == "done" {
			sawDone = true
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}
	if !sawDone || text.String() != "雪豹与虎均为豹属物种。" {
		t.Fatalf("unexpected fallback result: done=%v text=%q", sawDone, text.String())
	}
}

func TestValidateRequestAssistantAndUserLimits(t *testing.T) {
	longAssistant := strings.Repeat("猫", 3000)
	if err := ValidateRequest(ChatRequest{
		Messages: []ChatMessage{
			{Role: "user", Content: "对比物种"},
			{Role: "assistant", Content: longAssistant},
			{Role: "user", Content: "继续"},
		},
	}); err != nil {
		t.Fatalf("expected 3000-rune assistant history to be accepted, got %v", err)
	}

	longUser := strings.Repeat("豹", 2001)
	if err := ValidateRequest(ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: longUser}},
	}); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("expected >2000-rune user message to be rejected, got %v", err)
	}
}

func TestAutoHighlightFallbackFromQuestion(t *testing.T) {
	runTurn := func(query string) ([]UIAction, donePayload) {
		llm := &mockLLM{
			turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
				func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
					_ = onDelta("测试回答")
					return LLMResponse{Content: "测试回答"}, nil
				},
			},
		}
		svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
		var actions []UIAction
		var done donePayload
		if err := svc.Chat(context.Background(), ChatRequest{
			Messages: []ChatMessage{{Role: "user", Content: query}},
		}, func(ev StreamEvent) error {
			switch ev.Event {
			case "action":
				actions = append(actions, ev.Data.(UIAction))
			case "done":
				done = ev.Data.(donePayload)
			}
			return nil
		}); err != nil {
			t.Fatalf("Chat(%q) failed: %v", query, err)
		}
		return actions, done
	}

	// 1. Relation query -> open_path
	actions, done := runTurn("雪豹和家猫在分类上是什么亲戚关系？")
	if len(actions) != 1 || actions[0].Type != "open_path" {
		t.Fatalf("expected 1 open_path action, got %+v", actions)
	}
	gotIDs := strings.Join(actions[0].NodeIDs, ",")
	if !strings.Contains(gotIDs, "mdd:1006024") || !strings.Contains(gotIDs, "mdd:1006000") {
		t.Fatalf("expected snow leopard and domestic cat IDs in %v", actions[0].NodeIDs)
	}
	if strings.Contains(gotIDs, "taxon:family:felidae") {
		t.Fatalf("expected root family felidae to be excluded when specific taxa match, got %v", actions[0].NodeIDs)
	}
	if len(done.Entities) != 2 {
		t.Fatalf("expected 2 entity chips in done, got %+v", done.Entities)
	}

	// 2. Comparison query -> open_comparison
	actions, _ = runTurn("对比雪豹和虎")
	if len(actions) != 1 || actions[0].Type != "open_comparison" || len(actions[0].NodeIDs) != 2 {
		t.Fatalf("expected open_comparison with 2 species, got %+v", actions)
	}

	// 3. Globe query -> open_globe
	actions, _ = runTurn("在地球上看看雪豹")
	if len(actions) != 1 || actions[0].Type != "open_globe" || actions[0].NodeID != "mdd:1006024" {
		t.Fatalf("expected open_globe for snow leopard, got %+v", actions)
	}

	// 4. Conservation query -> switch_graph conservation
	actions, _ = runTurn("哪些猫科动物最濒危？")
	if len(actions) != 1 || actions[0].Type != "switch_graph" || actions[0].GraphMode != "conservation" {
		t.Fatalf("expected switch_graph conservation, got %+v", actions)
	}

	// 5. Single species distribution query -> switch_graph geography star graph
	actions, _ = runTurn("雪豹在哪里有分布？")
	if len(actions) != 1 || actions[0].Type != "switch_graph" || actions[0].GraphMode != "geography" || actions[0].NodeID != "mdd:1006024" {
		t.Fatalf("expected switch_graph geography for snow leopard, got %+v", actions)
	}

	// 6. Plain taxon query -> highlight_nodes
	actions, _ = runTurn("介绍一下雪豹和虎")
	if len(actions) != 1 || actions[0].Type != "highlight_nodes" || len(actions[0].NodeIDs) != 2 {
		t.Fatalf("expected highlight_nodes with 2 species, got %+v", actions)
	}

	// 7. Higher-taxon query -> highlight_nodes expands to descendants
	actions, done = runTurn("豹属有哪些物种？")
	if len(actions) != 1 || actions[0].Type != "highlight_nodes" {
		t.Fatalf("expected highlight_nodes for genus query, got %+v", actions)
	}
	genusIDs := strings.Join(actions[0].NodeIDs, ",")
	if !strings.Contains(genusIDs, "taxon:genus:panthera") || !strings.Contains(genusIDs, "mdd:1006024") || !strings.Contains(genusIDs, "mdd:1006023") {
		t.Fatalf("expected genus and descendant species IDs in %v", actions[0].NodeIDs)
	}
	if len(done.Entities) != 3 {
		t.Fatalf("expected 3 entity chips in done, got %+v", done.Entities)
	}
}

func TestDuplicateToolCallBreaksLoopAndSynthesizes(t *testing.T) {
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(_ LLMRequest, _ func(string) error) (LLMResponse, error) {
				return LLMResponse{
					ToolCalls: []LLMToolCall{{
						ID:       "tc_1",
						Type:     "function",
						Function: LLMToolCallFunction{Name: "get_species_detail", Arguments: `{"speciesId":"mdd:1006024"}`},
					}},
				}, nil
			},
			func(_ LLMRequest, _ func(string) error) (LLMResponse, error) {
				// Model repeats exact same tool call instead of answering.
				return LLMResponse{
					ToolCalls: []LLMToolCall{{
						ID:       "tc_2",
						Type:     "function",
						Function: LLMToolCallFunction{Name: "get_species_detail", Arguments: `{"speciesId":"mdd:1006024"}`},
					}},
				}, nil
			},
			func(req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				for _, m := range req.Messages {
					if m.Role == "tool" {
						t.Fatalf("synthesis turn should not contain role:tool")
					}
				}
				_ = onDelta("雪豹主要分布于中国等地。")
				return LLMResponse{Content: "雪豹主要分布于中国等地。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
	var text strings.Builder
	var sawDone bool
	var sawError bool
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "在地球上看看雪豹的分布"}},
	}, func(ev StreamEvent) error {
		switch ev.Event {
		case "delta":
			text.WriteString(ev.Data.(deltaPayload).Content)
		case "done":
			sawDone = true
		case "error":
			sawError = true
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}
	if sawError || !sawDone || text.String() != "雪豹主要分布于中国等地。" {
		t.Fatalf("expected clean synthesis after duplicate break, got err=%v done=%v text=%q", sawError, sawDone, text.String())
	}
}

func TestStreamingResetsLateToolRound(t *testing.T) {
	var text strings.Builder
	var resets int
	llm := &mockLLM{turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
		func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
			_ = onDelta("猫科")
			if text.String() != "猫科" {
				t.Fatal("expected the first chunk during generation")
			}
			return LLMResponse{Content: "猫科", ToolCalls: []LLMToolCall{{
				ID: "stats", Type: "function", Function: LLMToolCallFunction{Name: "get_catalog_stats", Arguments: "{}"},
			}}}, nil
		},
		func(_ LLMRequest, _ func(string) error) (LLMResponse, error) {
			return LLMResponse{Content: "图谱收录了46个物种。"}, nil
		},
	}}
	svc := NewService(config.Config{}, &fakeCatalog{}, llm)
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "收录了多少物种？"}},
	}, func(ev StreamEvent) error {
		switch ev.Event {
		case "delta":
			text.WriteString(ev.Data.(deltaPayload).Content)
		case "reset":
			resets++
			text.Reset()
		}
		return nil
	})
	if err != nil || resets != 1 || text.String() != "图谱收录了46个物种。" {
		t.Fatalf("unexpected reset: count=%d text=%q err=%v", resets, text.String(), err)
	}
}

func TestToolCallRoundDiscardsPreludeAndPreventsDuplicateReply(t *testing.T) {
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				_ = onDelta("你好！我是猫科知识图谱向导，正在为你查看图谱概览。")
				return LLMResponse{
					Content: "你好！我是猫科知识图谱向导，正在为你查看图谱概览。",
					ToolCalls: []LLMToolCall{
						{
							ID:   "call_stats",
							Type: "function",
							Function: struct {
								Name      string `json:"name"`
								Arguments string `json:"arguments"`
							}{Name: "get_catalog_stats", Arguments: `{}`},
						},
					},
				}, nil
			},
			func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				_ = onDelta("你好！我是猫科知识图谱向导，可以帮你查询物种分类与分布。")
				return LLMResponse{Content: "你好！我是猫科知识图谱向导，可以帮你查询物种分类与分布。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
	var text strings.Builder
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "你好"}},
	}, func(ev StreamEvent) error {
		if ev.Event == "delta" {
			text.WriteString(ev.Data.(deltaPayload).Content)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}
	want := "你好！我是猫科知识图谱向导，可以帮你查询物种分类与分布。"
	if text.String() != want {
		t.Fatalf("expected single clean greeting %q, got %q", want, text.String())
	}
}

func TestRegionSearchStallAutoEnrichesAndSynthesizes(t *testing.T) {
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				_ = onDelta("好")
				_ = onDelta("的，我来查查中国有哪些物种分布…")
				return LLMResponse{
					Content: "好的，我来查查中国有哪些物种分布…",
					ToolCalls: []LLMToolCall{
						{
							ID:   "call_search_cn",
							Type: "function",
							Function: struct {
								Name      string `json:"name"`
								Arguments string `json:"arguments"`
							}{Name: "search_entities", Arguments: `{"query":"中国","kind":"region"}`},
						},
					},
				}, nil
			},
			func(_ LLMRequest, _ func(string) error) (LLMResponse, error) {
				return LLMResponse{}, nil
			},
			func(req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				last := req.Messages[len(req.Messages)-1].Content
				if !strings.Contains(last, "get_region_species") || !strings.Contains(last, "雪豹") {
					t.Fatalf("expected enriched get_region_species output in synthesis prompt, got %s", last)
				}
				_ = onDelta("中国确定的猫科物种包括雪豹、虎和家猫。")
				return LLMResponse{Content: "中国确定的猫科物种包括雪豹、虎和家猫。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
	var text strings.Builder
	var actions []UIAction
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "中国有什么物种分布"}},
	}, func(ev StreamEvent) error {
		switch ev.Event {
		case "delta":
			text.WriteString(ev.Data.(deltaPayload).Content)
		case "action":
			actions = append(actions, ev.Data.(UIAction))
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}
	want := "中国确定的猫科物种包括雪豹、虎和家猫。"
	if text.String() != want {
		t.Fatalf("expected %q without prelude, got %q", want, text.String())
	}
	if len(actions) == 0 {
		t.Fatalf("expected canvas action to be emitted")
	}
}

func TestDeferredLookupPromiseWithoutToolCallAutoFetchesRegion(t *testing.T) {
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				_ = onDelta("好的，我来帮您查一下中国有哪些猫科物种分布，请稍等。")
				return LLMResponse{Content: "好的，我来帮您查一下中国有哪些猫科物种分布，请稍等。"}, nil
			},
			func(req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				last := req.Messages[len(req.Messages)-1].Content
				if !strings.Contains(last, "get_region_species") || !strings.Contains(last, "雪豹") {
					t.Fatalf("expected auto-fetched get_region_species output, got %s", last)
				}
				_ = onDelta("中国分布有雪豹、虎和家猫。")
				return LLMResponse{Content: "中国分布有雪豹、虎和家猫。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &fakeCatalog{}, llm)
	var text strings.Builder
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "中国有什么物种分布"}},
	}, func(ev StreamEvent) error {
		if ev.Event == "delta" {
			text.WriteString(ev.Data.(deltaPayload).Content)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}
	if text.String() != "中国分布有雪豹、虎和家猫。" {
		t.Fatalf("expected recovered synthesis without stalled prelude, got %q", text.String())
	}
}

type embeddedRegionCatalog struct {
	fakeCatalog
}

func (c *embeddedRegionCatalog) Taxonomy(context.Context) (model.Taxonomy, error) {
	base, err := c.fakeCatalog.Taxonomy(context.Background())
	if err != nil {
		return model.Taxonomy{}, err
	}
	lynx := &model.TaxonomyNode{
		Taxon: model.Taxon{
			ID:             "mdd:1006050",
			Rank:           "species",
			ScientificName: "Lynx canadensis",
			NameZh:         strPtr("加拿大猞猁"),
			DisplayName:    "加拿大猞猁",
		},
	}
	base.Items[0].Children[1].Children = append(base.Items[0].Children[1].Children, &model.TaxonomyNode{
		Taxon:    model.Taxon{ID: "taxon:genus:lynx", Rank: "genus", ScientificName: "Lynx", NameZh: strPtr("猞猁属"), DisplayName: "猞猁属"},
		Children: []*model.TaxonomyNode{lynx},
	})
	return base, nil
}

func (c *embeddedRegionCatalog) Species(ctx context.Context, id string) (model.SpeciesDetail, error) {
	if id == "mdd:1006050" {
		return model.SpeciesDetail{
			Species:         model.Species{Taxon: model.Taxon{ID: id, Rank: "species", ScientificName: "Lynx canadensis", NameZh: strPtr("加拿大猞猁"), DisplayName: "加拿大猞猁"}, IsDomestic: boolPtr(false)},
			TaxonomyVersion: model.TaxonomyVersion,
			TaxonomyPath: []model.Taxon{
				{ID: "taxon:family:felidae", Rank: "family", ScientificName: "Felidae", DisplayName: "猫科"},
				{ID: "taxon:subfamily:felinae", Rank: "subfamily", ScientificName: "Felinae", DisplayName: "猫亚科"},
				{ID: "taxon:genus:lynx", Rank: "genus", ScientificName: "Lynx", DisplayName: "猞猁属"},
			},
		}, nil
	}
	return c.fakeCatalog.Species(ctx, id)
}

func (c *embeddedRegionCatalog) ListRegions(_ context.Context, filter model.RegionFilter) (model.RegionList, error) {
	all := []model.Region{
		{ID: "region:country:CN", Kind: "country", DisplayName: "中国", NameZh: strPtr("中国"), NameEn: strPtr("China"), ISO2: strPtr("CN")},
		{ID: "region:country:CA", Kind: "country", DisplayName: "加拿大", NameZh: strPtr("加拿大"), NameEn: strPtr("Canada"), ISO2: strPtr("CA")},
	}
	if strings.TrimSpace(filter.Q) == "" {
		return model.RegionList{Items: all, Page: model.Page{Number: 1, Size: 100, Total: int64(len(all))}}, nil
	}
	return model.RegionList{Items: all[:1]}, nil
}

func TestAutoFetchPrefersSpeciesOverEmbeddedRegionName(t *testing.T) {
	llm := &mockLLM{
		turns: []func(LLMRequest, func(string) error) (LLMResponse, error){
			func(_ LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				_ = onDelta("好的，我来为您查询加拿大猞猁的资料，请稍等。")
				return LLMResponse{Content: "好的，我来为您查询加拿大猞猁的资料，请稍等。"}, nil
			},
			func(req LLMRequest, onDelta func(string) error) (LLMResponse, error) {
				last := req.Messages[len(req.Messages)-1].Content
				if !strings.Contains(last, "get_species_detail") || !strings.Contains(last, "Lynx canadensis") {
					t.Fatalf("expected get_species_detail for Lynx canadensis, got %s", last)
				}
				if strings.Contains(last, "get_region_species") {
					t.Fatalf("expected Canada region query NOT to be triggered for Lynx canadensis, got %s", last)
				}
				_ = onDelta("加拿大猞猁（Lynx canadensis）属于猫亚科猞猁属。")
				return LLMResponse{Content: "加拿大猞猁（Lynx canadensis）属于猫亚科猞猁属。"}, nil
			},
		},
	}

	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &embeddedRegionCatalog{}, llm)
	var text strings.Builder
	err := svc.Chat(context.Background(), ChatRequest{
		Messages: []ChatMessage{{Role: "user", Content: "介绍一下加拿大猞猁"}},
	}, func(ev StreamEvent) error {
		if ev.Event == "delta" {
			text.WriteString(ev.Data.(deltaPayload).Content)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Chat failed: %v", err)
	}
	if text.String() != "加拿大猞猁（Lynx canadensis）属于猫亚科猞猁属。" {
		t.Fatalf("unexpected response: %q", text.String())
	}
}

type pagedRegionsCatalog struct {
	fakeCatalog
}

func (c *pagedRegionsCatalog) ListRegions(_ context.Context, filter model.RegionFilter) (model.RegionList, error) {
	all := make([]model.Region, 0, 157)
	for i := 0; i < 156; i++ {
		name := "地区" + string(rune('A'+i%26)) + string(rune('0'+i/26))
		all = append(all, model.Region{
			ID:          "region:country:" + name,
			Kind:        "country",
			DisplayName: name,
			NameZh:      &name,
		})
	}
	all = append(all, model.Region{
		ID:          "region:country:CL",
		Kind:        "country",
		DisplayName: "智利",
		NameZh:      strPtr("智利"),
		NameEn:      strPtr("Chile"),
		ISO2:        strPtr("CL"),
	})

	page := filter.Page
	if page <= 0 {
		page = 1
	}
	size := filter.PageSize
	if size <= 0 || size > 100 {
		size = 100
	}
	start := (page - 1) * size
	if start >= len(all) {
		return model.RegionList{Page: model.Page{Number: page, Size: size, Total: int64(len(all))}}, nil
	}
	end := start + size
	if end > len(all) {
		end = len(all)
	}
	return model.RegionList{
		Items: all[start:end],
		Page:  model.Page{Number: page, Size: size, Total: int64(len(all))},
	}, nil
}

func TestMatchRegionsPaginatesBeyond100(t *testing.T) {
	svc := NewService(config.Config{AgentTimeout: 10 * time.Second, AgentMaxToolRounds: 4, AgentRateLimitPerMin: 10}, &pagedRegionsCatalog{}, &mockLLM{})
	matched := svc.matchRegionsInQuery(context.Background(), "智利有哪些猫科动物？")
	if len(matched) != 1 || matched[0].ID != "region:country:CL" {
		t.Fatalf("expected region:country:CL from page 2, got %+v", matched)
	}
}
