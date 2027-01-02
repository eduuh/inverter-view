"""costs.py, by itself and through the service."""

import sys
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import automations as au  # noqa: E402
import costs as co  # noqa: E402
import solar_settings as ss  # noqa: E402
import test_solar_automations as base  # noqa: E402
import test_solar_settings as service  # noqa: E402

PANELS = {"at": "2026-07-01", "what": "Panels", "amount": 48000}
REFUND = {"at": "2026-06-01", "what": "Sold the generator", "amount": -5000.5}
PRICE = {"from": "2026-07-01", "perKwh": 28.4}


class Costs(base.Case):
    def setUp(self):
        super().setUp()
        self.costs = co.Costs(self.path)

    def say(self, items=(), prices=(), version=None):
        self.costs.change({"version": version or self.costs.show()["version"], "items": list(items), "prices": list(prices)})

    def test_keeps_them_oldest_first(self):
        self.say([PANELS, {**REFUND, "more": 1}], [PRICE, {"from": "2026-01-01", "perKwh": 25}])
        kept = co.Costs(self.path).show()
        self.assertEqual(kept, {"version": 2, "items": [REFUND, PANELS], "prices": [{"from": "2026-01-01", "perKwh": 25}, PRICE]})

    def test_keeps_which_inverter_a_cost_was_for(self):
        self.say([{**PANELS, "system": "house"}, {**PANELS, "system": None}])
        self.assertEqual(co.Costs(self.path).show()["items"], [{**PANELS, "system": "house"}, PANELS])

    def test_what_is_refused(self):
        self.say([PANELS], [PRICE])
        before = self.costs.show()
        for items in ([{**PANELS, "amount": x}] for x in (0, "5", True, None, float("nan"), float("inf"), 1e10)):
            with self.subTest(items), self.assertRaises(au.Wrong):
                self.say(items)
        for items in ([{**PANELS, "system": ""}], [{**PANELS, "system": 5}], [{**PANELS, "at": "2026-02-30"}], [{**PANELS, "at": "20260701"}], [{**PANELS, "at": 5}], [{**PANELS, "what": " "}], [{**PANELS, "what": "x" * 61}], ["x"], [PANELS] * 301):
            with self.subTest(items[:1]), self.assertRaises(au.Wrong):
                self.say(items)
        for prices in ([{**PRICE, "perKwh": 0}], [{**PRICE, "perKwh": -1}], [PRICE, PRICE], [{"perKwh": 5}]):
            with self.subTest(prices), self.assertRaises(au.Wrong):
                self.say(prices=prices)
        for asked in (None, [], {"version": 2}, {"version": 2, "items": []}, {"version": 2, "items": {}, "prices": []}):
            with self.subTest(asked), self.assertRaises(au.Wrong):
                self.costs.change(asked)
        with self.assertRaises(au.Wrong):
            self.say(version=1)
        self.assertEqual(self.costs.show(), before)

    def test_a_full_disk_changes_nothing(self):
        with mock.patch.object(au, "write_whole", side_effect=OSError("full")), self.assertRaises(OSError):
            self.say([PANELS])
        self.assertEqual(self.costs.show()["items"], [])

    def test_a_broken_file_is_kept_for_a_look(self):
        for broken in ("{", "[]", '{"version": 1}'):
            Path(self.path).write_text(broken, encoding="utf-8")
            self.assertEqual(co.Costs(self.path).show()["version"], 1)
            self.assertEqual(Path(f"{self.path}.broken").read_text(encoding="utf-8"), broken)


class Http(base.Case):
    call = service.Service.call

    def test_through_the_service(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), ss.Settings(ss.House(), None, service.ORIGIN, costs=co.Costs(self.path)).handler())
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_address[1]}"
        asked, out = {"costs": {"version": 1, "items": [PANELS], "prices": [PRICE]}}, {"X-authentik-username": None}
        self.assertEqual(self.call("/settings/change", asked, **out)[0], 401)
        kept = {"version": 2, "items": [PANELS], "prices": [PRICE]}
        self.assertEqual(self.call("/settings/change", asked), (200, {"costs": kept}))
        self.assertEqual(self.call("/settings/change"), (200, {"user": "me", "costs": kept}))
        # What was spent is not for everyone who can open the page.
        status, found = self.call("/settings", **out)
        self.assertEqual((status, found), (200, {"inverters": {}, "prices": [PRICE]}))
        self.assertEqual(self.call("/settings/change", **out)[0], 401)
        self.assertEqual(self.call("/settings/change", asked)[0], 409)
        with mock.patch.object(au, "write_whole", side_effect=OSError("full")):
            self.assertEqual(self.call("/settings/change", {"costs": kept})[0], 500)

    def test_a_service_without_them(self):
        with self.assertRaises(ss.Failed):
            ss.Settings(ss.House(), None, service.ORIGIN).post("me", {"costs": {}})


if __name__ == "__main__":
    unittest.main()
