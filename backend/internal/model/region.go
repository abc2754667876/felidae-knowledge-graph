package model

type Region struct {
	ID          string  `json:"id"`
	Kind        string  `json:"kind"`
	NameZh      *string `json:"nameZh"`
	NameEn      *string `json:"nameEn"`
	DisplayName string  `json:"displayName"`
	ISO2        *string `json:"iso2"`
	CodeSystem  *string `json:"codeSystem"`
}
type RegionFilter struct {
	Kind, Q, ID    string
	Page, PageSize int
}
type RegionList struct {
	Items []Region `json:"items"`
	Page  Page     `json:"page"`
}
type DistributionEvidence struct {
	StatementID    string  `json:"statementId"`
	SourceRecordID string  `json:"sourceRecordId"`
	ReleaseID      string  `json:"releaseId"`
	SourceID       string  `json:"sourceId"`
	SourceName     *string `json:"sourceName"`
	SourceURL      *string `json:"sourceUrl"`
	Citation       *string `json:"citation"`
	License        *string `json:"license"`
}
type Distribution struct {
	Region
	PresenceQualifier string                 `json:"presenceQualifier"`
	Evidence          []DistributionEvidence `json:"evidence"`
}
type DistributionList struct {
	Items []Distribution `json:"items"`
	Page  Page           `json:"page"`
}
