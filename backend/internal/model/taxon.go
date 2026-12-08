package model

const TaxonomyVersion = "MDD-2.5"

type Taxon struct {
	ID             string  `json:"id"`
	Rank           string  `json:"rank"`
	ScientificName string  `json:"scientificName"`
	NameZh         *string `json:"nameZh"`
	NameEn         *string `json:"nameEn"`
	DisplayName    string  `json:"displayName"`
}
type Species struct {
	Taxon
	IsDomestic *bool `json:"isDomestic"`
	IsExtinct  *bool `json:"isExtinct"`
}
type SpeciesDetail struct {
	Species
	TaxonomyVersion string  `json:"taxonomyVersion"`
	Authority       *string `json:"authority"`
	AuthorityYear   *string `json:"authorityYear"`
	TypeLocality    *string `json:"typeLocality"`
	TaxonomyFlagged *bool   `json:"taxonomyFlagged"`
	TaxonomyPath    []Taxon `json:"taxonomyPath"`
}
type TaxonRecord struct {
	SpeciesDetail
	ParentID string
}
type Page struct {
	Number int   `json:"number"`
	Size   int   `json:"size"`
	Total  int64 `json:"total"`
}
type SpeciesList struct {
	Items []Species `json:"items"`
	Page  Page      `json:"page"`
}
type SpeciesFilter struct {
	Q, GenusID, SubfamilyID, RegionID, Presence, ReportedStatus, Sort string
	IncludeDomestic                                                   bool
	Page, PageSize                                                    int
}
type TaxonomyNode struct {
	Taxon
	Children []*TaxonomyNode `json:"children"`
}
type Taxonomy struct {
	TaxonomyVersion string          `json:"taxonomyVersion"`
	Items           []*TaxonomyNode `json:"items"`
}
type TaxonDetail struct {
	Taxon
	TaxonomyVersion string  `json:"taxonomyVersion"`
	Parent          *Taxon  `json:"parent"`
	Children        []Taxon `json:"children"`
}
