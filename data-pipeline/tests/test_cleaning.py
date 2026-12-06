import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/clean"))
from clean_gbif_occurrences import classify
from clean_traits import match, validate_value


class GbifCleaningTests(unittest.TestCase):
    def setUp(self):
        self.row = {"speciesKey": "1", "occurrenceStatus": "DETECTED", "basisOfRecord": "HUMAN_OBSERVATION",
                    "establishmentMeans": "native", "decimalLatitude": "35", "decimalLongitude": "100",
                    "year": "2020", "eventDate": "2020-01-01", "coordinateUncertaintyInMeters": "100",
                    "issue": "", "license": "CC0_1_0"}
        self.mapping = {"1": [{"mddId": "42", "gbifDecisionStatus": "approved_exact_name", "isDomestic": "0"}]}

    def test_clean_point_is_accepted(self):
        self.assertEqual(classify(self.row, self.mapping, date(2026, 12, 6)), ("42", "accepted", []))

    def test_synonym_collision_requires_review(self):
        mapping = {"1": self.mapping["1"] + [{"mddId": "43", "gbifDecisionStatus": "hold_concept_split", "isDomestic": "0"}]}
        self.assertEqual(classify(self.row, mapping, date(2026, 12, 6))[1], "review")

    def test_approved_name_change_can_be_a_quality_accepted_point(self):
        self.mapping["1"][0]["gbifDecisionStatus"] = "approved_name_change"
        self.assertEqual(classify(self.row, self.mapping, date(2026, 12, 6))[1], "accepted")

    def test_held_concept_split_stays_in_review(self):
        self.mapping["1"][0]["gbifDecisionStatus"] = "hold_concept_split"
        _, quality, reasons = classify(self.row, self.mapping, date(2026, 12, 6))
        self.assertEqual(quality, "review")
        self.assertIn("taxon_hold_concept_split", reasons)

    def test_domestic_and_not_detected_are_excluded(self):
        self.mapping["1"][0]["isDomestic"] = "1"
        self.row["occurrenceStatus"] = "NOT_DETECTED"
        _, quality, reasons = classify(self.row, self.mapping, date(2026, 12, 6))
        self.assertEqual(quality, "excluded")
        self.assertEqual(reasons, ["domestic_taxon", "not_detected"])

    def test_missing_precision_is_coarse_only(self):
        self.row["coordinateUncertaintyInMeters"] = ""
        self.assertEqual(classify(self.row, self.mapping, date(2026, 12, 6))[1], "coarse_only")

    def test_future_day_is_reviewed_within_snapshot_year(self):
        self.row["eventDate"] = "2026-12-31"
        self.row["year"] = "2026"
        self.assertIn("event_date_invalid_or_future", classify(self.row, self.mapping, date(2026, 12, 6))[2])

    def test_historical_name_stays_under_review(self):
        self.assertEqual(match("Old name", {}, {"Old name": ["42"]}), ("42", "historical_name_review"))
        self.assertEqual(match("Old name", {}, {"Old name": ["42", "43"]}),
                         (None, "unmatched_or_ambiguous"))

    def test_trait_numeric_screen_keeps_zero_diet_but_rejects_missing_code(self):
        self.assertEqual(validate_value("Diet-Vfish", "0"), ("candidate", ""))
        self.assertEqual(validate_value("5-1_AdultBodyMass_g", "-999"),
                         ("invalid", "nonpositive_measurement"))


if __name__ == "__main__":
    unittest.main()
