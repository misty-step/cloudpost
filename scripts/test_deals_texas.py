"""Offline fixtures for Texas registry, agreements and city audit."""
import csv
from datetime import date
from hashlib import sha256
from io import StringIO
import unittest
from unittest.mock import patch

import deals_texas as tx

TODAY = date(2026, 12, 15)
LOCAL = {
    tx.KEY: "0004880", tx.COUNTY: "Tarrant", tx.BODY: "Build a data center.",
    "Government Type": "City", "Local Government Name": "Fort Worth",
    "Agreement status": "Active", "Entity Name": "Winner, LLC", "Agreement Type": "New",
    "Effective Date": "2015-07-13", "Expiration Date": "2037-12-31",
    "Previous agreement number": "", "Contact email": "private@example.org",
}


def filings(*rows):
    data = StringIO()
    writer = csv.DictWriter(data, fieldnames=[*LOCAL, tx.COUNTY+" (2)"])
    writer.writeheader()
    writer.writerows(rows)
    return data.getvalue().encode("utf-8-sig")


def registry(*rows):
    header = "".join(f"<th>{c}</th>" for c in tx.HEADER)
    body = "".join("<tr>"+"".join(f"<td>{c}</td>" for c in row)+"</tr>" for row in rows)
    return "".join(f"<details><summary>Registered Qualifying {prefix}Data Center Projects</summary>"
                   f"<table><thead><tr>{header}</tr></thead><tbody>{'' if prefix else body}</tbody>"
                   "</table></details>" for prefix in ("", "Large ")).encode()


class TexasTests(unittest.TestCase):
    def test_roles_share_one_project_and_registration_does_not_imply_delivery(self):
        cells = ["Project", "5/1/2025", "Owner", "DC000001-OW1", "Company", "DC000001-OC1",
                 "Operator", "DC000001-OP2", ""]
        row, = tx.registrations(registry(cells), TODAY)
        self.assertEqual(row["id"], "tx-reg-dc000001")
        self.assertEqual(row["place"], "TX")
        self.assertIsNone(row["value"])
        self.assertNotIn("outcome", row)
        self.assertNotIn("deal", row)
        self.assertEqual(tx.registrations(registry(cells, cells), TODAY), [])
        for col, value in [(1, "5/2/2027"), (3, "LD000001-OW1"), (7, "DC000005-OP2"), (8, "1/1/2025")]:
            changed = cells.copy()
            changed[col] = value
            self.assertEqual(tx.registrations(registry(changed), TODAY), [])
        with self.assertRaises(ValueError):
            tx.registrations(registry(cells).replace(b"Owner Name", b"Other"), TODAY)

    def test_program_requirements_are_never_project_awards(self):
        page = (b"<h2>Qualifying Data Centers Overview</h2><details>"
                b"<summary>Certification Requirements</summary>"
                b"creating at least 20 qualifying jobs in the county and "
                b"capital investment of at least $200 million over a five-year period</details>")
        rows = list(tx.policy(page))
        self.assertEqual([r["value"] for r in rows], [20, 200_000_000])
        self.assertTrue(all(r["kind"]=="policy" and "deal" not in r for r in rows))
        self.assertEqual(list(tx.policy(page.replace(b"$200", b"$150"))), [])

    def test_only_matching_terms_are_structured(self):
        row = dict(LOCAL, **{tx.KEY:"0006911"})
        terms = tx.fingerprint(row), tx.TERMS[row[tx.KEY]][1]
        with patch.dict(tx.TERMS, {row[tx.KEY]:terms}):
            terms = list(tx.local(filings(row), TODAY))
            self.assertEqual([r["value"] for r in terms], [80_000_000, 15])
            self.assertTrue(all(r["kind"]=="contract" and "outcome" not in r for r in terms))
            for key, changed in [("Entity Name","Other"), (tx.BODY,"A new data center agreement.")]:
                context, = tx.local(filings({**row, key:changed}), TODAY)
                self.assertEqual(context["kind"], "context")
                self.assertIsNone(context["value"])
                self.assertNotIn("private@", str(context))
        multi, = tx.local(filings({**row, tx.COUNTY+" (2)":"Dallas"}), TODAY)
        self.assertEqual(multi["place"], "TX")
        amended = {**row, tx.KEY:"0000180", "Previous agreement number":row[tx.KEY], tx.BODY:"Grant change"}
        self.assertEqual(list(tx.local(filings(row, amended), TODAY)), [])
        self.assertEqual(list(tx.local(filings(row, row), TODAY)), [])
        self.assertEqual(list(tx.local(filings({**row, "Agreement status":"Expired"}), TODAY)), [])

    def test_statement_of_intent_is_a_plan(self):
        row = {**LOCAL, tx.KEY:"0014278", tx.BODY:"Intends to invest in a data center."}
        terms = tx.fingerprint(row), tx.TERMS[row[tx.KEY]][1]
        with patch.dict(tx.TERMS, {row[tx.KEY]:terms}):
            plan, = tx.local(filings(row), TODAY)
            self.assertEqual((plan["kind"], plan["stage"]), ("plan", "projected"))

    def test_only_pinned_audit_and_matching_historical_agreement_can_decide(self):
        pdf = b"%PDF-test"
        amendment = {**LOCAL, tx.KEY:"0012683", "Previous agreement number":LOCAL[tx.KEY],
                     "Effective Date":"2018-10-25", tx.BODY:"Grant change"}
        with patch.object(tx, "WINNER_SHA", tx.fingerprint(LOCAL)):
            state = list(tx.local(filings(LOCAL, amendment), TODAY))
            self.assertEqual(len(state), 1)
            self.assertEqual(list(tx.local(filings({**LOCAL, tx.BODY:"Changed data center"}), TODAY)), [])
        with patch.object(tx, "AUDIT_SHA", sha256(pdf).hexdigest()):
            rows = list(tx.audited(pdf, state))
            self.assertEqual(len(rows), 8)
            self.assertEqual([r["outcome"] for r in rows if "outcome" in r], ["met"]*3+["missed"])
            self.assertEqual(rows[-1]["value"], 1_209_061)
            for contracted, final in zip(rows[::2], rows[1::2]):
                for field in ("deal", "place", "topic", "project", "unit", "due"):
                    self.assertEqual(contracted[field], final[field])
                self.assertNotIn("pilot", final)
                self.assertTrue(final["url"].endswith("#page=7"))
            for raw, source in [(pdf+b"changed", state), (pdf, []), (pdf, [dict(state[0], place="TX")])]:
                with self.assertRaises(ValueError):
                    list(tx.audited(raw, source))

    @patch("deals_texas.requests.get")
    def test_pinned_urls_and_no_redirects(self, get):
        with self.assertRaises(ValueError):
            tx.get(tx.INDEX+"?new")
        get.assert_not_called()
        response = get.return_value.__enter__.return_value
        response.status_code = 302
        with self.assertRaises(ValueError):
            tx.get(tx.AUDIT)
        self.assertFalse(get.call_args.kwargs["allow_redirects"])
