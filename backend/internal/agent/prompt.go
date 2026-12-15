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
4. **主动联动 3D 图谱画布**：
   - 当回答明确聚焦某一个物种、分类节点或国家/大洲时，可调用 control_canvas（focus_node / highlight_nodes / show_region / open_sidebar / open_globe）同步引导用户视角。
   - 回答多个物种或跨属对比（如“名字里带‘豹’的猫科都在豹属吗？”、“中国和印度共同分布的猫科”）时，优先调用 control_canvas(action="highlight_nodes", nodeIds=[...]) 在图谱中同时点亮这些节点。
5. **表达风格**：
   - 使用简洁、结构化的简体中文回答，合理使用项目符号或小标题，优先写实体中文名与学名（如“雪豹（Panthera uncia）”）。`

func buildSystemPrompt(roster string, ctx ChatContext) string {
	var b strings.Builder
	b.WriteString(baseSystemPrompt)
	if roster != "" {
		b.WriteString("\n\n## 当前猫科分类节点速查清单（MDD-2.5，共 63 个节点）\n")
		b.WriteString("格式：`id | 显示名 | 学名 | 层级`（可直接用于工具参数和 control_canvas）：\n")
		b.WriteString(roster)
	}
	if ctx.SelectedNodeID != "" {
		b.WriteString(fmt.Sprintf("\n\n## 当前前端画布上下文\n- 用户当前选中的节点 ID：`%s`（若用户使用“它”、“这个物种”、“这个属”等指代词，优先指该节点）。", ctx.SelectedNodeID))
	}
	return b.String()
}

func formatTaxonomyRoster(tax model.Taxonomy) string {
	var lines []string
	var walk func(nodes []*model.TaxonomyNode)
	walk = func(nodes []*model.TaxonomyNode) {
		for _, n := range nodes {
			if n == nil {
				continue
			}
			lines = append(lines, fmt.Sprintf("%s | %s | %s | %s", n.ID, n.DisplayName, n.ScientificName, n.Rank))
			if len(n.Children) > 0 {
				walk(n.Children)
			}
		}
	}
	walk(tax.Items)
	return strings.Join(lines, "\n")
}

func (s *Service) getTaxonomyRoster(ctx context.Context) string {
	s.rosterMu.Lock()
	cached := s.roster
	s.rosterMu.Unlock()
	if cached != "" {
		return cached
	}
	if s.catalog == nil {
		return ""
	}
	tax, err := s.catalog.Taxonomy(ctx)
	if err != nil {
		return ""
	}
	roster := formatTaxonomyRoster(tax)
	if roster != "" {
		s.rosterMu.Lock()
		s.roster = roster
		s.rosterMu.Unlock()
	}
	return roster
}
