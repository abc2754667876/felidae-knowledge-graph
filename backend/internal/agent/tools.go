package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

// Catalog defines the read-only service methods used by agent tools.
type Catalog interface {
	ListSpecies(context.Context, model.SpeciesFilter) (model.SpeciesList, error)
	Species(context.Context, string) (model.SpeciesDetail, error)
	Taxonomy(context.Context) (model.Taxonomy, error)
	Taxon(context.Context, string) (model.TaxonDetail, error)
	TaxonStats(context.Context, string, model.SidebarFilter) (model.TaxonStatistics, error)
	TaxonSpecies(context.Context, string, model.SidebarFilter) (model.TaxonMemberList, error)
	TaxonRegions(context.Context, string, model.SidebarFilter) (model.TaxonRegionList, error)
	ListRegions(context.Context, model.RegionFilter) (model.RegionList, error)
	Region(context.Context, string) (model.Region, error)
	RegionSpecies(context.Context, string, model.SpeciesFilter) (model.SpeciesList, error)
	SpeciesRegions(context.Context, string, model.RegionFilter) (model.DistributionList, error)
	ReportedStatus(context.Context, string) (model.SpeciesReportedStatus, error)
	SpeciesEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error)
	Stats(context.Context) (model.Statistics, error)
}

type turnTracker struct {
	entities         map[string]EntityRef
	order            []string
	sources          map[string]bool
	emit             func(StreamEvent) error
	canvasControlled bool
}

func newTurnTracker(emit func(StreamEvent) error) *turnTracker {
	return &turnTracker{
		entities: make(map[string]EntityRef),
		sources:  make(map[string]bool),
		emit:     emit,
	}
}

func (t *turnTracker) addEntity(ref EntityRef) {
	if ref.ID == "" || ref.Label == "" {
		return
	}
	if _, exists := t.entities[ref.ID]; !exists {
		t.order = append(t.order, ref.ID)
	}
	t.entities[ref.ID] = ref
}

func (t *turnTracker) addTaxon(taxon model.Taxon) {
	t.addEntity(EntityRef{
		ID:             taxon.ID,
		Type:           rankToNodeType(taxon.Rank),
		Label:          taxon.DisplayName,
		ScientificName: taxon.ScientificName,
	})
}

func (t *turnTracker) addRegion(region model.Region) {
	nodeType := "Country"
	if strings.EqualFold(region.Kind, "continent") {
		nodeType = "Continent"
	}
	t.addEntity(EntityRef{
		ID:    region.ID,
		Type:  nodeType,
		Label: region.DisplayName,
	})
}

func (t *turnTracker) addSource(src string) {
	if src != "" {
		t.sources[src] = true
	}
}

func (t *turnTracker) entityList() []EntityRef {
	out := make([]EntityRef, 0, len(t.order))
	for _, id := range t.order {
		out = append(out, t.entities[id])
	}
	return out
}

func (t *turnTracker) sourceList() []string {
	out := make([]string, 0, len(t.sources))
	for s := range t.sources {
		out = append(out, s)
	}
	return out
}

func rankToNodeType(rank string) string {
	switch strings.ToLower(rank) {
	case "family":
		return "Family"
	case "subfamily":
		return "Subfamily"
	case "genus":
		return "Genus"
	default:
		return "Species"
	}
}

func toolDefinitions() []LLMToolDefinition {
	def := func(name, desc, schema string) LLMToolDefinition {
		return LLMToolDefinition{
			Type: "function",
			Function: LLMFunctionSpec{
				Name:        name,
				Description: desc,
				Parameters:  json.RawMessage(schema),
			},
		}
	}
	return []LLMToolDefinition{
		def("search_entities",
			"按中文名、英文名、学名、别名或地区代码检索猫科物种、高阶分类（科/亚科/属）及国家/大洲地区。",
			`{"type":"object","properties":{"query":{"type":"string","description":"搜索关键词"},"kind":{"type":"string","enum":["all","species","taxon","region"],"description":"筛选类型，默认 all"}},"required":["query"]}`),
		def("get_species_detail",
			"获取单个物种的完整分类路径、别名、分类备注、模式产地、分布国家/大洲（含 reported/uncertain）及 MDD 转引保护状态。",
			`{"type":"object","properties":{"speciesId":{"type":"string","description":"物种节点 ID，例如 mdd:1006024"},"includeEvidence":{"type":"boolean","description":"是否附带公开证据明细"}},"required":["speciesId"]}`),
		def("get_taxon_detail",
			"获取科、亚科或属的统计、下属物种列表与分布汇总。",
			`{"type":"object","properties":{"taxonId":{"type":"string","description":"分类节点 ID"},"includeMembers":{"type":"boolean","description":"是否返回下属物种列表"}},"required":["taxonId"]}`),
		def("get_region_species",
			"查询指定国家或大洲分布的猫科物种列表，可按确定分布 reported、存疑 uncertain 或 all 筛选。",
			`{"type":"object","properties":{"regionId":{"type":"string","description":"地区节点 ID"},"presence":{"type":"string","enum":["reported","uncertain","all"],"description":"默认 all"},"includeDomestic":{"type":"boolean","description":"是否包含家猫，默认 true"}},"required":["regionId"]}`),
		def("get_catalog_stats",
			"获取猫科知识图谱全站统计（科/亚科/属/物种总数、野生与家养数量、国家与大洲数量及分布统计）。",
			`{"type":"object","properties":{}}`),
		def("intersect_regions",
			"计算多个国家或大洲共同分布的猫科物种交集及各地区差异分布，保留 reported 与 uncertain 限定。",
			`{"type":"object","properties":{"regionIds":{"type":"array","items":{"type":"string"},"minItems":2,"maxItems":5,"description":"地区 ID 列表（2 到 5 个）"},"presence":{"type":"string","enum":["reported","uncertain","all"],"description":"默认 all"}},"required":["regionIds"]}`),
		def("find_taxonomy_relation",
			"计算任意两个猫科分类节点（物种、属、亚科或科）的最近共同上级（LCA）与完整亲缘分类路径。",
			`{"type":"object","properties":{"entityIdA":{"type":"string","description":"第一个分类节点 ID"},"entityIdB":{"type":"string","description":"第二个分类节点 ID"}},"required":["entityIdA","entityIdB"]}`),
		def("compare_species",
			"横向对比 2 到 4 个物种的分类路径、MDD 转引保护状态、共同分布地区及各自独有分布地区。",
			`{"type":"object","properties":{"speciesIds":{"type":"array","items":{"type":"string"},"minItems":2,"maxItems":4,"description":"物种 ID 列表（2 到 4 个）"}},"required":["speciesIds"]}`),
		def("control_canvas",
			"联动控制前端 3D 多维图谱、路径探索、物种对比与 3D 分布地球。",
			`{"type":"object","properties":{"action":{"type":"string","enum":["focus_node","highlight_nodes","show_region","open_sidebar","open_globe","switch_graph","open_path","open_comparison"]},"graphMode":{"type":"string","enum":["taxonomy","geography","conservation","association"],"description":"目标图谱维度（用于 switch_graph）"},"nodeId":{"type":"string","description":"单个目标节点 ID（用于 focus_node / open_sidebar / open_globe / geography 物种星图）"},"nodeIds":{"type":"array","items":{"type":"string"},"description":"节点 ID 列表（用于 highlight_nodes / open_path / open_comparison）"},"focusNodeId":{"type":"string","description":"可选，高亮后同时定位镜头到该节点"},"regionId":{"type":"string","description":"地区节点 ID（用于 show_region / geography 地区星图）"}},"required":["action"]}`),
	}
}

func toolStatusLabel(name string) string {
	switch name {
	case "search_entities":
		return "正在检索物种、分类与地区…"
	case "get_species_detail":
		return "正在查询物种详情与分布证据…"
	case "get_taxon_detail":
		return "正在查询分类层级与成员统计…"
	case "get_region_species":
		return "正在查询地区猫科分布…"
	case "get_catalog_stats":
		return "正在统计全站猫科图谱数据…"
	case "intersect_regions":
		return "正在计算多地区共同分布…"
	case "find_taxonomy_relation":
		return "正在推导分类亲缘路径…"
	case "compare_species":
		return "正在横向对比物种特征与分布…"
	case "control_canvas":
		return "正在同步 3D 图谱视角…"
	default:
		return "正在查询图谱数据…"
	}
}

func (s *Service) executeTool(ctx context.Context, tracker *turnTracker, name, rawArgs string) string {
	if budget, ok := ctx.Value(toolBudgetKey{}).(*toolBudget); ok {
		if budget.remaining <= 0 {
			budget.exhausted = true
			return `{"error":"tool call limit exceeded"}`
		}
		budget.remaining--
	}
	result, err := s.runTool(ctx, tracker, name, rawArgs)
	if err != nil {
		b, _ := json.Marshal(map[string]string{"error": err.Error()})
		return string(b)
	}
	b, err := json.Marshal(result)
	if err != nil {
		b2, _ := json.Marshal(map[string]string{"error": err.Error()})
		return string(b2)
	}
	return string(b)
}

func (s *Service) runTool(ctx context.Context, tracker *turnTracker, name, rawArgs string) (any, error) {
	if strings.TrimSpace(rawArgs) == "" {
		rawArgs = "{}"
	}
	switch name {
	case "search_entities":
		var args struct {
			Query string `json:"query"`
			Kind  string `json:"kind"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		return s.toolSearchEntities(ctx, tracker, args.Query, args.Kind)

	case "get_species_detail":
		var args struct {
			SpeciesID       string `json:"speciesId"`
			IncludeEvidence bool   `json:"includeEvidence"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		return s.toolSpeciesDetail(ctx, tracker, args.SpeciesID, args.IncludeEvidence)

	case "get_taxon_detail":
		var args struct {
			TaxonID        string `json:"taxonId"`
			IncludeMembers bool   `json:"includeMembers"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		return s.toolTaxonDetail(ctx, tracker, args.TaxonID, args.IncludeMembers)

	case "get_region_species":
		var args struct {
			RegionID        string `json:"regionId"`
			Presence        string `json:"presence"`
			IncludeDomestic *bool  `json:"includeDomestic"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		includeDomestic := true
		if args.IncludeDomestic != nil {
			includeDomestic = *args.IncludeDomestic
		}
		return s.toolRegionSpecies(ctx, tracker, args.RegionID, args.Presence, includeDomestic)

	case "get_catalog_stats":
		tracker.addSource(model.TaxonomyVersion)
		return s.catalog.Stats(ctx)

	case "intersect_regions":
		var args struct {
			RegionIDs []string `json:"regionIds"`
			Presence  string   `json:"presence"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		return s.toolIntersectRegions(ctx, tracker, args.RegionIDs, args.Presence)

	case "find_taxonomy_relation":
		var args struct {
			EntityIDA string `json:"entityIdA"`
			EntityIDB string `json:"entityIdB"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		return s.toolFindTaxonomyRelation(ctx, tracker, args.EntityIDA, args.EntityIDB)

	case "compare_species":
		var args struct {
			SpeciesIDs []string `json:"speciesIds"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		return s.toolCompareSpecies(ctx, tracker, args.SpeciesIDs)

	case "control_canvas":
		var args struct {
			Action      string   `json:"action"`
			Type        string   `json:"type"`
			GraphMode   string   `json:"graphMode"`
			NodeID      string   `json:"nodeId"`
			NodeIDs     []string `json:"nodeIds"`
			FocusNodeID string   `json:"focusNodeId"`
			RegionID    string   `json:"regionId"`
		}
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return nil, fmt.Errorf("invalid arguments: %w", err)
		}
		actionType := args.Action
		if actionType == "" {
			actionType = args.Type
		}
		return s.toolControlCanvas(tracker, UIAction{
			Type:        actionType,
			GraphMode:   args.GraphMode,
			NodeID:      args.NodeID,
			NodeIDs:     args.NodeIDs,
			FocusNodeID: args.FocusNodeID,
			RegionID:    args.RegionID,
		})

	default:
		return nil, fmt.Errorf("unknown tool: %s", name)
	}
}

func (s *Service) toolSearchEntities(ctx context.Context, tracker *turnTracker, query, kind string) (any, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, fmt.Errorf("query is required")
	}
	if kind == "" {
		kind = "all"
	}
	tracker.addSource(model.TaxonomyVersion)

	type searchOutput struct {
		Species []model.Species `json:"species,omitempty"`
		Taxa    []model.Taxon   `json:"taxa,omitempty"`
		Regions []model.Region  `json:"regions,omitempty"`
	}
	var out searchOutput
	lower := strings.ToLower(q)

	if kind == "all" || kind == "species" {
		list, err := s.catalog.ListSpecies(ctx, model.SpeciesFilter{
			Q:               q,
			IncludeDomestic: true,
			Page:            1,
			PageSize:        50,
			Sort:            "scientificName",
		})
		if err != nil {
			return nil, err
		}
		out.Species = list.Items
		for _, sp := range list.Items {
			tracker.addTaxon(sp.Taxon)
		}
	}

	if kind == "all" || kind == "taxon" {
		tax, err := s.catalog.Taxonomy(ctx)
		if err != nil {
			return nil, err
		}
		var walk func([]*model.TaxonomyNode)
		walk = func(nodes []*model.TaxonomyNode) {
			for _, n := range nodes {
				if n == nil {
					continue
				}
				if n.Rank != "species" && taxonMatches(n.Taxon, lower) {
					out.Taxa = append(out.Taxa, n.Taxon)
					tracker.addTaxon(n.Taxon)
				}
				walk(n.Children)
			}
		}
		walk(tax.Items)
	}

	if kind == "all" || kind == "region" {
		regs, err := s.catalog.ListRegions(ctx, model.RegionFilter{Q: q, Page: 1, PageSize: 50})
		if err != nil {
			return nil, err
		}
		out.Regions = regs.Items
		for _, reg := range regs.Items {
			tracker.addRegion(reg)
		}
	}

	return out, nil
}

func taxonMatches(t model.Taxon, lower string) bool {
	if strings.Contains(strings.ToLower(t.DisplayName), lower) ||
		strings.Contains(strings.ToLower(t.ScientificName), lower) {
		return true
	}
	if t.NameZh != nil && strings.Contains(strings.ToLower(*t.NameZh), lower) {
		return true
	}
	if t.NameEn != nil && strings.Contains(strings.ToLower(*t.NameEn), lower) {
		return true
	}
	return false
}

type compactRegion struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
	Kind        string `json:"kind"`
}

func toCompactRegion(r model.Region) compactRegion {
	return compactRegion{ID: r.ID, DisplayName: r.DisplayName, Kind: r.Kind}
}

type compactStatus struct {
	Code          *string `json:"code"`
	RawValue      *string `json:"rawValue,omitempty"`
	SourceVersion *string `json:"sourceVersion,omitempty"`
}

func toCompactStatus(rs *model.ReportedStatus) *compactStatus {
	if rs == nil {
		return nil
	}
	return &compactStatus{
		Code:          rs.Code,
		RawValue:      rs.RawValue,
		SourceVersion: rs.SourceVersion,
	}
}

type compactSpeciesSummary struct {
	ID             string   `json:"id"`
	DisplayName    string   `json:"displayName"`
	ScientificName string   `json:"scientificName"`
	NameEn         *string  `json:"nameEn,omitempty"`
	IsDomestic     *bool    `json:"isDomestic,omitempty"`
	IsExtinct      *bool    `json:"isExtinct,omitempty"`
	TaxonomyPath   []string `json:"taxonomyPath"`
}

func toCompactSpecies(d model.SpeciesDetail) compactSpeciesSummary {
	path := make([]string, 0, len(d.TaxonomyPath))
	for _, p := range d.TaxonomyPath {
		path = append(path, p.DisplayName)
	}
	return compactSpeciesSummary{
		ID:             d.ID,
		DisplayName:    d.DisplayName,
		ScientificName: d.ScientificName,
		NameEn:         d.NameEn,
		IsDomestic:     d.IsDomestic,
		IsExtinct:      d.IsExtinct,
		TaxonomyPath:   path,
	}
}

func (s *Service) allSpeciesRegions(ctx context.Context, speciesID string) ([]model.Distribution, error) {
	var all []model.Distribution
	for page := 1; page <= 5; page++ {
		res, err := s.catalog.SpeciesRegions(ctx, speciesID, model.RegionFilter{Page: page, PageSize: 100})
		if err != nil {
			return nil, err
		}
		all = append(all, res.Items...)
		if int64(len(all)) >= res.Page.Total || len(res.Items) == 0 {
			break
		}
	}
	return all, nil
}

func (s *Service) toolSpeciesDetail(ctx context.Context, tracker *turnTracker, id string, includeEvidence bool) (any, error) {
	if strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("speciesId is required")
	}
	detail, err := s.catalog.Species(ctx, id)
	if err != nil {
		return nil, err
	}
	tracker.addTaxon(detail.Taxon)
	tracker.addSource(detail.TaxonomyVersion)
	for _, p := range detail.TaxonomyPath {
		tracker.addTaxon(p)
	}

	dists, err := s.allSpeciesRegions(ctx, id)
	if err != nil {
		return nil, err
	}
	status, err := s.catalog.ReportedStatus(ctx, id)
	if err != nil {
		return nil, err
	}

	var reportedRegions, uncertainRegions []compactRegion
	for _, dist := range dists {
		tracker.addRegion(dist.Region)
		if dist.PresenceQualifier == "uncertain" {
			uncertainRegions = append(uncertainRegions, toCompactRegion(dist.Region))
		} else {
			reportedRegions = append(reportedRegions, toCompactRegion(dist.Region))
		}
	}

	type speciesOutput struct {
		Species          model.SpeciesDetail `json:"species"`
		ReportedStatus   *compactStatus      `json:"reportedStatus"`
		StatusDisclaimer string              `json:"statusDisclaimer"`
		ReportedRegions  []compactRegion     `json:"reportedRegions"`
		UncertainRegions []compactRegion     `json:"uncertainRegions"`
		Evidence         []model.Evidence    `json:"evidence,omitempty"`
	}
	out := speciesOutput{
		Species:          detail,
		ReportedStatus:   toCompactStatus(status.ReportedStatus),
		StatusDisclaimer: "以上保护状态为 MDD v2.5 转引快照（reportedConservationStatus），非 IUCN Red List 最新正式评估。",
		ReportedRegions:  reportedRegions,
		UncertainRegions: uncertainRegions,
	}
	if includeEvidence {
		ev, err := s.catalog.SpeciesEvidence(ctx, id, model.EvidenceFilter{Page: 1, PageSize: 20})
		if err != nil {
			return nil, err
		}
		out.Evidence = ev.Items
	}
	return out, nil
}

func (s *Service) toolTaxonDetail(ctx context.Context, tracker *turnTracker, id string, includeMembers bool) (any, error) {
	if strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("taxonId is required")
	}
	detail, err := s.catalog.Taxon(ctx, id)
	if err != nil {
		return nil, err
	}
	tracker.addTaxon(detail.Taxon)
	tracker.addSource(detail.TaxonomyVersion)
	for _, p := range detail.TaxonomyPath {
		tracker.addTaxon(p)
	}

	stats, err := s.catalog.TaxonStats(ctx, id, model.SidebarFilter{
		SpeciesFilter: model.SpeciesFilter{IncludeDomestic: true},
	})
	if err != nil {
		return nil, err
	}
	regions, err := s.catalog.TaxonRegions(ctx, id, model.SidebarFilter{
		SpeciesFilter: model.SpeciesFilter{IncludeDomestic: true, Page: 1, PageSize: 100},
	})
	if err != nil {
		return nil, err
	}
	for _, r := range regions.Items {
		tracker.addRegion(r.Region)
	}

	type taxonOutput struct {
		Taxon   model.TaxonDetail     `json:"taxon"`
		Stats   model.TaxonStatistics `json:"stats"`
		Regions []model.TaxonRegion   `json:"regions"`
		Members []model.TaxonMember   `json:"members,omitempty"`
	}
	out := taxonOutput{
		Taxon:   detail,
		Stats:   stats,
		Regions: regions.Items,
	}
	if includeMembers {
		members, err := s.catalog.TaxonSpecies(ctx, id, model.SidebarFilter{
			SpeciesFilter: model.SpeciesFilter{IncludeDomestic: true, Page: 1, PageSize: 100},
			IncludeStatus: true,
		})
		if err != nil {
			return nil, err
		}
		out.Members = members.Items
		for _, m := range members.Items {
			tracker.addTaxon(m.Taxon)
		}
	}
	return out, nil
}

func (s *Service) toolRegionSpecies(ctx context.Context, tracker *turnTracker, regionID, presence string, includeDomestic bool) (any, error) {
	if strings.TrimSpace(regionID) == "" {
		return nil, fmt.Errorf("regionId is required")
	}
	if presence == "" {
		presence = "all"
	}
	region, err := s.catalog.Region(ctx, regionID)
	if err != nil {
		return nil, err
	}
	tracker.addRegion(region)
	tracker.addSource(model.TaxonomyVersion)

	type regionOutput struct {
		Region           model.Region    `json:"region"`
		ReportedSpecies  []model.Species `json:"reportedSpecies,omitempty"`
		UncertainSpecies []model.Species `json:"uncertainSpecies,omitempty"`
	}
	out := regionOutput{Region: region}

	if presence == "reported" || presence == "all" {
		rep, err := s.catalog.RegionSpecies(ctx, regionID, model.SpeciesFilter{
			Presence:        "reported",
			IncludeDomestic: includeDomestic,
			Page:            1,
			PageSize:        100,
			Sort:            "scientificName",
		})
		if err != nil {
			return nil, err
		}
		out.ReportedSpecies = rep.Items
		for _, sp := range rep.Items {
			tracker.addTaxon(sp.Taxon)
		}
	}
	if presence == "uncertain" || presence == "all" {
		unc, err := s.catalog.RegionSpecies(ctx, regionID, model.SpeciesFilter{
			Presence:        "uncertain",
			IncludeDomestic: includeDomestic,
			Page:            1,
			PageSize:        100,
			Sort:            "scientificName",
		})
		if err != nil {
			return nil, err
		}
		out.UncertainSpecies = unc.Items
		for _, sp := range unc.Items {
			tracker.addTaxon(sp.Taxon)
		}
	}
	return out, nil
}

func (s *Service) toolIntersectRegions(ctx context.Context, tracker *turnTracker, regionIDs []string, presence string) (any, error) {
	if len(regionIDs) < 2 || len(regionIDs) > 5 {
		return nil, fmt.Errorf("regionIds must contain between 2 and 5 region IDs")
	}
	if presence == "" {
		presence = "all"
	}
	tracker.addSource(model.TaxonomyVersion)

	type regionEntry struct {
		Region    model.Region
		BySpecies map[string]string // speciesID -> "reported" | "uncertain"
		Catalog   map[string]model.Species
	}

	entries := make([]regionEntry, 0, len(regionIDs))
	for _, rid := range regionIDs {
		reg, err := s.catalog.Region(ctx, rid)
		if err != nil {
			return nil, err
		}
		tracker.addRegion(reg)

		entry := regionEntry{
			Region:    reg,
			BySpecies: make(map[string]string),
			Catalog:   make(map[string]model.Species),
		}
		for _, qual := range []string{"reported", "uncertain"} {
			if presence != "all" && presence != qual {
				continue
			}
			list, err := s.catalog.RegionSpecies(ctx, rid, model.SpeciesFilter{
				Presence:        qual,
				IncludeDomestic: true,
				Page:            1,
				PageSize:        100,
				Sort:            "scientificName",
			})
			if err != nil {
				return nil, err
			}
			for _, sp := range list.Items {
				entry.Catalog[sp.ID] = sp
				if _, exists := entry.BySpecies[sp.ID]; !exists || qual == "reported" {
					entry.BySpecies[sp.ID] = qual
				}
			}
		}
		entries = append(entries, entry)
	}

	type sharedSpeciesItem struct {
		Species            model.Species     `json:"species"`
		PresenceByRegionID map[string]string `json:"presenceByRegionId"`
	}
	type perRegionSummary struct {
		Region         model.Region    `json:"region"`
		TotalCount     int             `json:"totalCount"`
		UniqueToRegion []model.Species `json:"uniqueToRegion"`
	}

	var shared []sharedSpeciesItem
	for sid, sp := range entries[0].Catalog {
		inAll := true
		qualMap := map[string]string{entries[0].Region.ID: entries[0].BySpecies[sid]}
		for _, other := range entries[1:] {
			q, ok := other.BySpecies[sid]
			if !ok {
				inAll = false
				break
			}
			qualMap[other.Region.ID] = q
		}
		if inAll {
			tracker.addTaxon(sp.Taxon)
			shared = append(shared, sharedSpeciesItem{
				Species:            sp,
				PresenceByRegionID: qualMap,
			})
		}
	}

	summaries := make([]perRegionSummary, 0, len(entries))
	for idx, entry := range entries {
		var unique []model.Species
		for sid, sp := range entry.Catalog {
			foundElsewhere := false
			for oidx, other := range entries {
				if oidx == idx {
					continue
				}
				if _, ok := other.BySpecies[sid]; ok {
					foundElsewhere = true
					break
				}
			}
			if !foundElsewhere {
				unique = append(unique, sp)
			}
		}
		summaries = append(summaries, perRegionSummary{
			Region:         entry.Region,
			TotalCount:     len(entry.Catalog),
			UniqueToRegion: unique,
		})
	}

	return map[string]any{
		"regions":       summaries,
		"sharedSpecies": shared,
		"sharedCount":   len(shared),
	}, nil
}

func (s *Service) toolFindTaxonomyRelation(ctx context.Context, tracker *turnTracker, idA, idB string) (any, error) {
	if strings.TrimSpace(idA) == "" || strings.TrimSpace(idB) == "" {
		return nil, fmt.Errorf("entityIdA and entityIdB are required")
	}
	tax, err := s.catalog.Taxonomy(ctx)
	if err != nil {
		return nil, err
	}
	tracker.addSource(tax.TaxonomyVersion)

	paths := make(map[string][]model.Taxon)
	var walk func([]*model.TaxonomyNode, []model.Taxon)
	walk = func(nodes []*model.TaxonomyNode, prefix []model.Taxon) {
		for _, n := range nodes {
			if n == nil {
				continue
			}
			cur := make([]model.Taxon, len(prefix)+1)
			copy(cur, prefix)
			cur[len(prefix)] = n.Taxon
			paths[n.ID] = cur
			if len(n.Children) > 0 {
				walk(n.Children, cur)
			}
		}
	}
	walk(tax.Items, nil)

	pathA, okA := paths[idA]
	if !okA {
		return nil, fmt.Errorf("entity not found in taxonomy: %s", idA)
	}
	pathB, okB := paths[idB]
	if !okB {
		return nil, fmt.Errorf("entity not found in taxonomy: %s", idB)
	}

	lcaIndex := -1
	for i := 0; i < len(pathA) && i < len(pathB); i++ {
		if pathA[i].ID == pathB[i].ID {
			lcaIndex = i
		} else {
			break
		}
	}

	var lca *model.Taxon
	if lcaIndex >= 0 {
		lca = &pathA[lcaIndex]
	}
	for _, t := range pathA {
		tracker.addTaxon(t)
	}
	for _, t := range pathB {
		tracker.addTaxon(t)
	}

	var stepCount int
	if lcaIndex >= 0 {
		stepCount = (len(pathA) - 1 - lcaIndex) + (len(pathB) - 1 - lcaIndex)
	}

	return map[string]any{
		"entityA":              pathA[len(pathA)-1],
		"entityB":              pathB[len(pathB)-1],
		"lowestCommonAncestor": lca,
		"pathA":                pathA,
		"pathB":                pathB,
		"stepsBetween":         stepCount,
	}, nil
}

func (s *Service) toolCompareSpecies(ctx context.Context, tracker *turnTracker, speciesIDs []string) (any, error) {
	if len(speciesIDs) < 2 || len(speciesIDs) > 4 {
		return nil, fmt.Errorf("speciesIds must contain between 2 and 4 species IDs")
	}
	tracker.addSource(model.TaxonomyVersion)

	type comparedItem struct {
		Species             compactSpeciesSummary `json:"species"`
		ReportedStatus      *compactStatus        `json:"reportedStatus"`
		ReportedRegionCount int                   `json:"reportedRegionCount"`
		ReportedRegions     []compactRegion       `json:"reportedRegions"`
		UncertainRegions    []compactRegion       `json:"uncertainRegions"`
	}

	items := make([]comparedItem, 0, len(speciesIDs))
	reportedSets := make([]map[string]compactRegion, 0, len(speciesIDs))

	for _, sid := range speciesIDs {
		detail, err := s.catalog.Species(ctx, sid)
		if err != nil {
			return nil, err
		}
		tracker.addTaxon(detail.Taxon)
		for _, p := range detail.TaxonomyPath {
			tracker.addTaxon(p)
		}
		status, err := s.catalog.ReportedStatus(ctx, sid)
		if err != nil {
			return nil, err
		}
		dists, err := s.allSpeciesRegions(ctx, sid)
		if err != nil {
			return nil, err
		}
		var rep, unc []compactRegion
		repSet := make(map[string]compactRegion)
		for _, d := range dists {
			tracker.addRegion(d.Region)
			cr := toCompactRegion(d.Region)
			if d.PresenceQualifier == "uncertain" {
				unc = append(unc, cr)
			} else {
				rep = append(rep, cr)
				repSet[d.ID] = cr
			}
		}
		items = append(items, comparedItem{
			Species:             toCompactSpecies(detail),
			ReportedStatus:      toCompactStatus(status.ReportedStatus),
			ReportedRegionCount: len(rep),
			ReportedRegions:     rep,
			UncertainRegions:    unc,
		})
		reportedSets = append(reportedSets, repSet)
	}

	var sharedReported []compactRegion
	for rid, reg := range reportedSets[0] {
		all := true
		for _, set := range reportedSets[1:] {
			if _, ok := set[rid]; !ok {
				all = false
				break
			}
		}
		if all {
			sharedReported = append(sharedReported, reg)
		}
	}

	uniqueBySpecies := make(map[string][]compactRegion, len(items))
	for i, item := range items {
		var unique []compactRegion
		for rid, reg := range reportedSets[i] {
			elsewhere := false
			for j, other := range reportedSets {
				if i == j {
					continue
				}
				if _, ok := other[rid]; ok {
					elsewhere = true
					break
				}
			}
			if !elsewhere {
				unique = append(unique, reg)
			}
		}
		uniqueBySpecies[item.Species.ID] = unique
	}

	return map[string]any{
		"items":                 items,
		"sharedReportedRegions": sharedReported,
		"uniqueReportedRegions": uniqueBySpecies,
		"statusDisclaimer":      "保护状态为 MDD v2.5 转引快照，非 IUCN Red List 最新正式评估。",
	}, nil
}

func (s *Service) toolControlCanvas(tracker *turnTracker, action UIAction) (any, error) {
	switch action.Type {
	case "focus_node", "open_sidebar", "open_globe":
		if action.NodeID == "" && action.FocusNodeID != "" {
			action.NodeID = action.FocusNodeID
		}
		if action.NodeID == "" && len(action.NodeIDs) > 0 {
			action.NodeID = action.NodeIDs[0]
		}
		if action.NodeID == "" && action.Type != "open_globe" {
			return nil, fmt.Errorf("nodeId is required for %s", action.Type)
		}
	case "highlight_nodes":
		if len(action.NodeIDs) == 0 && action.NodeID != "" {
			action.NodeIDs = []string{action.NodeID}
		}
		if len(action.NodeIDs) == 0 {
			return nil, fmt.Errorf("nodeIds is required for highlight_nodes")
		}
	case "show_region":
		if action.RegionID == "" {
			action.RegionID = action.NodeID
		}
		if action.RegionID == "" {
			return nil, fmt.Errorf("regionId is required for show_region")
		}
	case "switch_graph":
		switch action.GraphMode {
		case "taxonomy", "geography", "conservation", "association":
		default:
			return nil, fmt.Errorf("graphMode must be one of taxonomy, geography, conservation, association")
		}
	case "open_path":
		if len(action.NodeIDs) < 2 {
			return nil, fmt.Errorf("at least 2 nodeIds are required for open_path")
		}
	case "open_comparison":
		if len(action.NodeIDs) < 2 {
			return nil, fmt.Errorf("at least 2 species nodeIds are required for open_comparison")
		}
		if len(action.NodeIDs) > 4 {
			action.NodeIDs = action.NodeIDs[:4]
		}
	default:
		return nil, fmt.Errorf("unsupported canvas action: %s", action.Type)
	}

	if tracker.emit != nil {
		if err := tracker.emit(StreamEvent{Event: "action", Data: action}); err != nil {
			return nil, err
		}
	}
	tracker.canvasControlled = true
	return map[string]any{"dispatched": true, "action": action}, nil
}
