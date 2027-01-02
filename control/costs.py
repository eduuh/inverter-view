"""What the solar system cost, and what a unit of grid power costs, for the page's Payback.

It only keeps what is put in on the page: the savings are worked out there, from the readings.
The price of a unit is open, as the page shows it to everyone. The costs are only for who is signed in.

Standard library only.
"""

import datetime
import json
import math
import os
import re
import threading

import automations

MOST_ITEMS, MOST_PRICES = 300, 100


def day(value):
    """A date as 2026-07-09. Raises Wrong."""
    try:
        good = isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) and datetime.date.fromisoformat(value).year >= 2000
    except ValueError:
        good = False
    automations.need(good, "A date is not understood.")
    return value


def number(value, most, what):
    automations.need(type(value) in (int, float) and math.isfinite(value) and abs(value) <= most, f"{what} is not understood.")
    return value


def clean(asked):
    """(items, prices) with only what belongs in them, oldest first. Raises Wrong."""
    need, items, prices = automations.need, asked.get("items"), asked.get("prices")
    need(all(isinstance(x, list) and all(isinstance(y, dict) for y in x) for x in (items, prices)), "Not understood.")
    need(len(items) <= MOST_ITEMS and len(prices) <= MOST_PRICES, f"At most {MOST_ITEMS} costs and {MOST_PRICES} prices can be kept.")
    items = [{"at": day(x.get("at")), "what": automations.text(x.get("what"), 60, "What it was for").strip(), "amount": number(x.get("amount"), 1e9, "An amount"),
              # The page's name for the inverter it was for. Without: for all of them.
              **({"system": automations.text(x["system"], 60, "An inverter")} if x.get("system") is not None else {})} for x in items]
    prices = [{"from": day(x.get("from")), "perKwh": number(x.get("perKwh"), 1e6, "A price")} for x in prices]
    need(all(x["amount"] for x in items), "An amount cannot be 0.")
    need(all(x["perKwh"] > 0 for x in prices), "A price must be more than 0.")
    need(len({x["from"] for x in prices}) == len(prices), "There are two prices from the same day.")
    return sorted(items, key=lambda x: x["at"]), sorted(prices, key=lambda x: x["from"])


class Costs:
    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        self.kept = {"version": 1, "items": [], "prices": []}
        try:
            with open(path, encoding="utf-8") as file:
                found = json.load(file)
            items, prices = clean(found)
            self.kept = {"version": int(found["version"]), "items": items, "prices": prices}
        except FileNotFoundError:
            pass
        except (ValueError, KeyError, TypeError, AttributeError, automations.Wrong) as exc:
            os.replace(path, f"{path}.broken")
            print(f"costs: the file is broken, starting without: {exc!r}", flush=True)

    def show(self):
        return self.kept

    def change(self, asked):
        """All of them, in place of the ones there are, with the version they were made from.
        Raises Wrong, or OSError, and then nothing has changed."""
        automations.need(isinstance(asked, dict), "Not understood.")
        items, prices = clean(asked)
        with self.lock:
            automations.need(asked.get("version") == self.kept["version"], "The costs were changed meanwhile. Look at them again first.")
            kept = {"version": self.kept["version"] + 1, "items": items, "prices": prices}
            automations.write_whole(self.path, kept)
            self.kept = kept
