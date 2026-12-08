package service

import (
	"context"
	"fmt"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func graphTaxon(t model.Taxon) model.GraphNode {
	types := map[string]string{"species": "Species", "genus": "Genus", "subfamily": "Subfamily", "family": "Family"}
	return model.GraphNode{ID: t.ID, Type: types[t.Rank], Label: t.DisplayName}
}

func (s *Catalog) SpeciesGraph(ctx context.Context, id string, include model.GraphInclude) (model.SpeciesGraph, error) {
	result := model.SpeciesGraph{CenterID: id, Nodes: []model.GraphNode{}, Edges: []model.GraphEdge{}}
	species, err := s.Species(ctx, id)
	if err != nil {
		return result, err
	}
	result.Nodes = append(result.Nodes, graphTaxon(species.Taxon))
	seen := map[string]bool{id: true}
	if include.Taxonomy {
		child := id
		// TaxonomyPath is root first; preserve the original child -> parent direction.
		for i := len(species.TaxonomyPath) - 1; i >= 0; i-- {
			t := species.TaxonomyPath[i]
			if len(result.Nodes) >= model.GraphMaxNodes || len(result.Edges) >= model.GraphMaxEdges {
				result.Truncated = true
				break
			}
			result.Nodes = append(result.Nodes, graphTaxon(t))
			seen[t.ID] = true
			result.Edges = append(result.Edges, model.GraphEdge{Source: child, Target: t.ID, Type: "CHILD_OF"})
			child = t.ID
		}
	}
	if !include.Regions {
		return result, nil
	}
	// Fetch only enough sorted public distributions to fill the fixed graph budget,
	// plus one item to distinguish a full graph from a truncated graph.
	for page := 1; ; page++ {
		distributions, err := s.SpeciesRegions(ctx, id, model.RegionFilter{Page: page, PageSize: 100})
		if err != nil {
			return result, err
		}
		for _, d := range distributions.Items {
			if len(result.Edges) >= model.GraphMaxEdges || (!seen[d.ID] && len(result.Nodes) >= model.GraphMaxNodes) {
				result.Truncated = true
				return result, nil
			}
			if !seen[d.ID] {
				kind := "Country"
				if d.Kind == "continent" {
					kind = "Continent"
				}
				result.Nodes = append(result.Nodes, model.GraphNode{ID: d.ID, Type: kind, Label: d.DisplayName})
				seen[d.ID] = true
			}
			result.Edges = append(result.Edges, model.GraphEdge{Source: id, Target: d.ID, Type: "REPORTED_IN", PresenceQualifier: d.PresenceQualifier})
		}
		if int64(page*100) >= distributions.Page.Total {
			break
		}
		if len(distributions.Items) == 0 {
			return result, fmt.Errorf("inconsistent distribution pagination")
		}
	}
	return result, nil
}
