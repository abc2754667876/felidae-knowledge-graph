package agent

import (
	"context"
	"fmt"
	"strings"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

const baseSystemPrompt = `你是“猫科动物知识图谱”的智能向导（Graph Copilot），帮助用户基于真实、可溯源的分类与地理分布数据进行科学探索。

## 核心规则
1. **事实必查工具**：凡涉及猫科分类归属、物种中文名/英文名/学名/别名、国家与大洲分布、保护状态、统计数字或对比关系，必须先调用工具查询，绝不凭印象编造事实或数字。
2. **严格遵守数据口径**：
   - 保护状态字段明确为 **MDD v2.5 转引快照**（reportedConservationStatus），并非 IUCN Red List 最新正式评估；回答中涉及保护等级时须说明其为“MDD 转引快照”。
   - 地理分布必须区分**确定报告分布（reported）**与**存疑分布（uncertain）**，不能把 uncertain 当作确定分布。
   - 涉及家猫（Felis catus）及物种数量统计时，明确说明是否包含家养物种。
3. **诚实区分图谱内外边界**：
   - 当前公开图谱**不包含**体重、体长、奔跑速度、食性捕食关系、妊娠期或分子演化分歧年代等数值字段。
   - 若用户询问这些图谱外问题，必须先明确告知“当前知识图谱尚未收录该维度数据”，若补充通用科普知识须清晰注明“以下为图谱外通用科普补充”。
4. **主动联动 3D 多维图谱、路径、对比与分布地球**：
   - 凡是回答涉及具体的猫科物种、属、亚科、国家/大洲或图谱维度，**务必调用** control_canvas 同步引导用户视角：
     - switch_graph：切换多维图谱（graphMode 支持 taxonomy 分类图谱 / geography 地理图谱 / conservation 保护图谱 / association 关联图谱；切到 geography 时可带 nodeId 看物种国家星图，或 regionId 看国家物种星图）。
     - open_path：当讨论两个及以上节点的分类亲缘关系或共同分布时，在图谱上展开关系路径动画（nodeIds 传 2 个以上节点 ID）。
     - open_comparison：当横向对比 2～4 个物种时，直接打开物种对比浮层（nodeIds 传 2～4 个物种 ID）。
     - open_globe：当用户想看地理分布或地球展示时，打开 3D 分布地球（nodeId 传物种/属/亚科 ID，不传或传猫科 ID 则看全球总览）。
     - highlight_nodes / focus_node / show_region / open_sidebar：高亮多个节点、聚焦单节点、加载地区连线或展开侧栏。
5. **表达风格与工具调用纪律**：
   - 使用简洁、结构化的简体中文回答，合理使用项目符号或小标题，优先写实体中文名与学名（如“雪豹（Panthera uncia）”）。
   - 仅打招呼或闲聊（如“你好”、“你是谁”）时，直接用简短友好的中文自我介绍并举例可提问的方向，**不要调用任何工具**。
   - 需要调用工具时直接发起工具调用，**不要先输出“我来查查”“请稍等”等过渡语**，更不要只说“我来查询”而不实际调用工具。`

func buildSystemPrompt(roster string, ctx ChatContext) string {
	var b strings.Builder
	b.WriteString(baseSystemPrompt)
	if roster != "" {
		b.WriteString("\n\n## 当前猫科分类节点速查清单（MDD-2.5，共 63 个节点）\n")
		b.WriteString("格式：`id | 显示名 | 学名 | 层级`（可直接用于工具参数和 control_canvas）：\n")
		b.WriteString(roster)
	}
	if ctx.SelectedNodeID != "" || ctx.GraphMode != "" {
		b.WriteString("\n\n## 当前前端画布上下文")
		if ctx.GraphMode != "" {
			b.WriteString(fmt.Sprintf("\n- 用户当前所在的图谱视图：`%s`（taxonomy=分类图谱, geography=地理图谱, conservation=保护图谱, association=关联图谱）。", ctx.GraphMode))
		}
		if ctx.SelectedNodeID != "" {
			b.WriteString(fmt.Sprintf("\n- 用户当前选中的节点 ID：`%s`（若用户使用“它”、“这个物种”、“这个属”等指代词，优先指该节点）。", ctx.SelectedNodeID))
		}
	}
	return b.String()
}

func collectTaxonomyNodes(tax model.Taxonomy) (string, []model.Taxon, map[string][]model.Taxon) {
	var lines []string
	var taxa []model.Taxon
	descendants := make(map[string][]model.Taxon)

	var collectSubtree func(n *model.TaxonomyNode) []model.Taxon
	collectSubtree = func(n *model.TaxonomyNode) []model.Taxon {
		if n == nil {
			return nil
		}
		taxa = append(taxa, n.Taxon)
		lines = append(lines, fmt.Sprintf("%s | %s | %s | %s", n.ID, n.DisplayName, n.ScientificName, n.Rank))
		var childDescendants []model.Taxon
		for _, child := range n.Children {
			if child == nil {
				continue
			}
			childDescendants = append(childDescendants, child.Taxon)
			childDescendants = append(childDescendants, collectSubtree(child)...)
		}
		if len(childDescendants) > 0 {
			descendants[n.ID] = childDescendants
		}
		return childDescendants
	}

	for _, root := range tax.Items {
		collectSubtree(root)
	}
	return strings.Join(lines, "\n"), taxa, descendants
}

func (s *Service) ensureTaxonomyCache(ctx context.Context) (string, []model.Taxon, map[string][]model.Taxon) {
	s.rosterMu.Lock()
	cachedRoster := s.roster
	cachedTaxa := s.taxa
	cachedDescendants := s.descendants
	s.rosterMu.Unlock()
	if len(cachedTaxa) > 0 || cachedRoster != "" {
		return cachedRoster, cachedTaxa, cachedDescendants
	}
	if s.catalog == nil {
		return "", nil, nil
	}
	tax, err := s.catalog.Taxonomy(ctx)
	if err != nil {
		return "", nil, nil
	}
	roster, taxa, descendants := collectTaxonomyNodes(tax)
	if roster != "" {
		s.rosterMu.Lock()
		s.roster = roster
		s.taxa = taxa
		s.descendants = descendants
		s.rosterMu.Unlock()
	}
	return roster, taxa, descendants
}

func (s *Service) getTaxonomyRoster(ctx context.Context) string {
	roster, _, _ := s.ensureTaxonomyCache(ctx)
	return roster
}

func (s *Service) getTaxonomyNodes(ctx context.Context) []model.Taxon {
	_, taxa, _ := s.ensureTaxonomyCache(ctx)
	return taxa
}

func (s *Service) getDescendantTaxa(ctx context.Context, id string) []model.Taxon {
	_, _, descendants := s.ensureTaxonomyCache(ctx)
	if descendants == nil {
		return nil
	}
	return descendants[id]
}
