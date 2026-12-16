"""Тесты разбора ответа XMLStock: python3 serp/test-xmlstock-serp.py"""
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("serp", Path(__file__).with_name("xmlstock-serp.py"))
serp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serp)

SAMPLE = """<?xml version="1.0" encoding="utf-8"?>
<yandexsearch version="1.0"><response><results><grouping>
<group><doc><url>https://www.engelvoelkers.com/ae/en/resources/luxury-architects-dubai</url><title>Top <hlword>Luxury</hlword> Home Architects</title></doc></group>
<group><doc><url>https://isto.ae/projects/</url><title>Projects | ISTO</title></doc></group>
<group><doc><url>https://www.algedra.ae/ar/blog/x</url><title>Algedra</title></doc></group>
</grouping></results></response></yandexsearch>"""

DOMAINS = [
    {"name": "ISTO", "type": "company", "domain": "isto.ae"},
    {"name": "Algedra", "type": "competitor", "domain": "algedra.ae"},
    {"name": "Engel & Völkers", "type": "source", "domain": "engelvoelkers.com"},
]


class ParseTest(unittest.TestCase):
    def test_positions_and_titles(self):
        rows = serp.parse_serp(SAMPLE)
        self.assertEqual([r["position"] for r in rows], [1, 2, 3])
        self.assertEqual(rows[0]["title"], "Top Luxury Home Architects")

    def test_domain_match_handles_www_and_subdomains(self):
        rows = serp.parse_serp(SAMPLE)
        names = [(serp.match_domain(r["url"], DOMAINS) or {}).get("name") for r in rows]
        self.assertEqual(names, ["Engel & Völkers", "ISTO", "Algedra"])

    def test_error_is_raised(self):
        with self.assertRaises(RuntimeError):
            serp.parse_serp("<yandexsearch><response><error code='42'>Bad key</error></response></yandexsearch>")

    def test_key_is_masked_in_dry_run(self):
        import os
        os.environ.update({"XMLSTOCK_URL": "https://example.test/google/xml/", "XMLSTOCK_USER": "u", "XMLSTOCK_KEY": "secret"})
        url = serp.build_url("villa architect", "en", mask_key=True)
        self.assertNotIn("secret", url)
        self.assertIn("query=villa+architect", url)


if __name__ == "__main__":
    unittest.main()
