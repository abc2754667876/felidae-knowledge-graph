package model

type SidebarFilter struct {
	SpeciesFilter
	Kind                          string
	IncludeStatus, IncludeRegions bool
}
type TaxonCounts struct {
	Subfamilies            int `json:"subfamilies"`
	Genera                 int `json:"genera"`
	Species                int `json:"species"`
	WildSpecies            int `json:"wildSpecies"`
	DomesticSpecies        int `json:"domesticSpecies"`
	UnknownDomesticSpecies int `json:"unknownDomesticSpecies"`
}
type StatusCount struct {
	Code         string `json:"code"`
	SpeciesCount int    `json:"speciesCount"`
}
type TaxonStatistics struct {
	TaxonID                    string         `json:"taxonId"`
	TaxonomyVersion            string         `json:"taxonomyVersion"`
	IncludeDomestic            bool           `json:"includeDomestic"`
	Counts                     TaxonCounts    `json:"counts"`
	SpeciesByChild             []SpeciesGroup `json:"speciesByChild"`
	ReportedStatusCounts       []StatusCount  `json:"reportedStatusCounts"`
	MissingReportedStatusCount int            `json:"missingReportedStatusCount"`
}
type RegionsSummary struct {
	Continents            []Region `json:"continents"`
	ReportedCountryCount  int      `json:"reportedCountryCount"`
	UncertainCountryCount int      `json:"uncertainCountryCount"`
	CountryCount          int      `json:"countryCount"`
}
type TaxonMember struct {
	Species
	TaxonomyFlagged *bool           `json:"taxonomyFlagged"`
	Genus           *Taxon          `json:"genus"`
	Subfamily       *Taxon          `json:"subfamily"`
	ReportedStatus  *StatusSummary  `json:"reportedStatus"`
	RegionsSummary  *RegionsSummary `json:"regionsSummary,omitempty"`
}
type TaxonMemberList struct {
	Items []TaxonMember `json:"items"`
	Page  Page          `json:"page"`
}
type TaxonRegion struct {
	Region                Region `json:"region"`
	ReportedSpeciesCount  int64  `json:"reportedSpeciesCount"`
	UncertainSpeciesCount int64  `json:"uncertainSpeciesCount"`
	SpeciesCount          int64  `json:"speciesCount"`
}
type TaxonRegionList struct {
	Items []TaxonRegion `json:"items"`
	Page  Page          `json:"page"`
}

// SidebarDistribution is an internal batch projection, never serialized directly.
type SidebarDistribution struct {
	SpeciesID string
	Region    Region
	Presence  string
}
