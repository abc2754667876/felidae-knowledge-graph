package model

// PublicPredicates is the complete public fact allowlist. Restricted assessment
// and observation predicates must never be added implicitly.
var PublicPredicates = []string{"scientificName", "nameEn", "displayNameZh", "alias", "isDomestic", "isExtinct", "authority", "authorityYear", "typeLocality", "taxonomyFlagged", "reportedConservationStatus", "CHILD_OF", "REPORTED_IN", "taxonomyNotes", "subspeciesRaw", "typeLocalityPoint"}

type EvidenceFilter struct {
	Predicate      string
	Page, PageSize int
}
type Evidence struct {
	DistributionEvidence
	Predicate         string  `json:"predicate"`
	ValueKind         string  `json:"valueKind"`
	ValueString       *string `json:"valueString"`
	ValueBoolean      *bool   `json:"valueBoolean"`
	ObjectID          *string `json:"objectId"`
	RawValue          *string `json:"rawValue"`
	TaxonNameAtSource *string `json:"taxonNameAtSource"`
	AsName            *string `json:"asName"`
	SourceSnapshot    *string `json:"sourceSnapshot"`
	PresenceQualifier *string `json:"presenceQualifier"`
	SourceVersion     *string `json:"sourceVersion"`
	ReportedCode      *string `json:"reportedCode"`
}
type EvidenceList struct {
	Items []Evidence `json:"items"`
	Page  Page       `json:"page"`
}
type ReportedStatus struct {
	Code              *string                `json:"code"`
	RawValue          *string                `json:"rawValue"`
	AsName            *string                `json:"asName"`
	TaxonNameAtSource *string                `json:"taxonNameAtSource"`
	SourceSnapshot    *string                `json:"sourceSnapshot"`
	SourceVersion     *string                `json:"sourceVersion"`
	Evidence          []DistributionEvidence `json:"evidence"`
}
type SpeciesReportedStatus struct {
	SpeciesID      string          `json:"speciesId"`
	ReportedStatus *ReportedStatus `json:"reportedStatus"`
}
type Source struct {
	ID       string  `json:"id"`
	Name     *string `json:"name"`
	Homepage *string `json:"homepage"`
	Citation *string `json:"citation"`
}
type SourceList struct {
	Items []Source `json:"items"`
	Page  Page     `json:"page"`
}
type Release struct {
	ID          string  `json:"id"`
	SourceID    string  `json:"sourceId"`
	Version     *string `json:"version"`
	License     *string `json:"license"`
	LicenseURL  *string `json:"licenseUrl"`
	Citation    *string `json:"citation"`
	RetrievedAt *string `json:"retrievedAt"`
}
type ReleaseList struct {
	Items []Release `json:"items"`
	Page  Page      `json:"page"`
}
