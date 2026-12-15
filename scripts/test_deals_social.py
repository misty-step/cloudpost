import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

if __package__:
    from . import deals_social as social
else:
    import deals_social as social


ACCOUNT = "iowacapitaldispatch.com"
DID = social.PUBLISHERS[ACCOUNT][0]
NOW = datetime.now(timezone.utc)
WHEN = (NOW - timedelta(days=1)).isoformat()
POST = {
    "uri": f"at://{DID}/app.bsky.feed.post/3n4nkxopwcn2x",
    "cid": "original",
    "author": {"did": DID, "handle": ACCOUNT},
    "indexedAt": WHEN,
    "record": {
        "$type": "app.bsky.feed.post", "createdAt": WHEN, "text": "Iowa debates data centers.",
        "embed": {"external": {"title": "Data center tax proposal", "uri": f"https://{ACCOUNT}/debate"}},
    },
}


class SocialTests(unittest.TestCase):
    def test_state_account_only(self):
        row = social.candidate(POST, ACCOUNT, NOW)
        self.assertEqual((row["place"], row["topic"], row["kind"]), ("IA", "tax", "account"))
        self.assertEqual(row["date"], WHEN[:10])
        self.assertIn("SHA-256", row["locator"])
        self.assertNotIn("site", row)
        self.assertIsNone(row["value"])

    def test_ambiguous_old_or_misattributed(self):
        for record in [dict(reply={}), dict(text="Iowa and Illinois data centers."),
                       dict(createdAt=NOW.isoformat()), dict(embed={"external": {"uri": "https://example.net"}})]:
            post = dict(POST, record={**POST["record"], **record})
            self.assertIsNone(social.candidate(post, ACCOUNT, NOW))
        self.assertIsNone(social.candidate(POST, ACCOUNT, NOW + timedelta(days=100)))
        changed = dict(POST, author={"did": "other", "handle": ACCOUNT})
        self.assertIsNone(social.candidate(changed, ACCOUNT, NOW))

    def test_content_must_match_both_endpoints(self):
        changed = dict(POST, record=dict(POST["record"], text="Iowa changed data center rules."))
        for detail, quantity in [(POST, 1), (changed, 0), (dict(POST, cid="other"), 0)]:
            with patch.object(social, "PUBLISHERS", {ACCOUNT: (DID, "Iowa Capital Dispatch")}), \
                    patch.object(social, "fetch", side_effect=[{"feed": [{"post": POST}]}, {"posts": [detail]}]):
                self.assertEqual(len(social.collect()), quantity)
        with patch.object(social, "fetch", side_effect=social.requests.Timeout):
            self.assertEqual(social.collect(), [])
