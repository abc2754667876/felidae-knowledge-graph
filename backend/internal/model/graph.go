package model

const GraphMaxNodes = 200
const GraphMaxEdges = 256

type GraphInclude struct{ Taxonomy, Regions bool }
type GraphNode struct {
	ID    string `json:"id"`
	Type  string `json:"type"`
	Label string `json:"label"`
}
type GraphEdge struct {
	Source            string `json:"source"`
	Target            string `json:"target"`
	Type              string `json:"type"`
	PresenceQualifier string `json:"presenceQualifier,omitempty"`
}
type SpeciesGraph struct {
	CenterID  string      `json:"centerId"`
	Nodes     []GraphNode `json:"nodes"`
	Edges     []GraphEdge `json:"edges"`
	Truncated bool        `json:"truncated"`
}

type SpeciesGroup struct {
	Taxon
	SpeciesCount int `json:"speciesCount"`
}
type Statistics struct {
	TaxonomyVersion    string           `json:"taxonomyVersion"`
	Counts             StatisticsCounts `json:"counts"`
	SpeciesBySubfamily []SpeciesGroup   `json:"speciesBySubfamily"`
	SpeciesByGenus     []SpeciesGroup   `json:"speciesByGenus"`
}
type StatisticsCounts struct {
	Species                int   `json:"species"`
	WildSpecies            int   `json:"wildSpecies"`
	DomesticSpecies        int   `json:"domesticSpecies"`
	UnknownDomesticSpecies int   `json:"unknownDomesticSpecies"`
	Genera                 int   `json:"genera"`
	Subfamilies            int   `json:"subfamilies"`
	Families               int   `json:"families"`
	Countries              int64 `json:"countries"`
	Continents             int64 `json:"continents"`
}
