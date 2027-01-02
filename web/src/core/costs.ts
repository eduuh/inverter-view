/* What the system cost, what a unit from the grid costs, and when the one has paid for the other. The service that
   changes the settings keeps both (control/costs.py); the savings are worked out here, from the readings. */
import { createContext } from "react";
import { ask, type ControlConfig } from "./control";
import type { Site } from "./config";
import { DAY, now } from "./time";

/** Dates are as 2026-07-09. amount: below zero for money that came back. system: the id of the inverter it was for. Left out: for all of them. */
export interface Cost { at: string; what: string; amount: number; system?: string }
/** What a unit costs from that day on. */
export interface Price { from: string; perKwh: number }
export interface Costs {
  /** Has to be the same when they are changed, so that nobody undoes what another device did. */
  version: number;
  items: Cost[];
  prices: Price[];
}

/** Open to everyone. null: this site's service does not have them yet. */
export const readPrices = async ({ url }: ControlConfig) => ((await ask(url))?.prices as Price[] | undefined) ?? null;
/** Only when signed in, or it throws SignedOut. null: as above. */
export const readCosts = async ({ url }: ControlConfig) => ((await ask(`${url}/change`))?.costs as Costs | undefined) ?? null;
export async function saveCosts({ url }: ControlConfig, costs: Costs): Promise<Costs> {
  const body = await ask(`${url}/change`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ costs }) });
  return body!.costs as Costs;
}

/** The price on a day. `first`: before any that was put in. */
export const priceOn = (prices: Price[], first: number, day: string) => prices.reduce<Price | null>((best, p) => p.from <= day && (!best || p.from > best.from) ? p : best, null)?.perKwh ?? first;

/** The prices put in on the page, and the one in config.json that holds before them. */
export const PricesContext = createContext<{ prices: Price[]; first: number; setPrices(prices: Price[]): void }>({ prices: [], first: 0, setPrices: () => {} });
/** The site with the price of today in place of the one in config.json, so that every page uses it. */
export function withPrice(site: Site, prices: Price[]): Site {
  const { tariff } = site.config;
  return tariff && prices.length ? { ...site, config: { ...site.config, tariff: { ...tariff, perKwh: priceOn(prices, tariff.perKwh, site.clock.iso(now())) } } } : site;
}

/** A day, and the kWh the grid did not have to supply. null: no usable readings. */
export interface SavedDay { at: number; iso: string; kwh: number | null }
export interface Payback {
  spent: number; saved: number; kwh: number;
  /** Whole days without usable readings. */
  missing: number;
  /** Money a day, over the last known whole days, at today's price. null: too few days to say. */
  perDay: number | null;
  /** That many days. */
  over: number;
  /** When it is paid back if that goes on. null: not known, or never. */
  at: number | null;
  done: boolean;
  /** What had been saved by the end of each day. */
  climb: number[];
}

const RECENT = 30, FEWEST = 7;

/** days: in order, and the last one is today, which is not over yet. */
export function payback(days: SavedDay[], { items, prices }: Pick<Costs, "items" | "prices">, first: number, t: number): Payback {
  const known = days.slice(0, -1).flatMap(d => d.kwh == null ? [] : [d.kwh]), recent = known.slice(-RECENT), climb: number[] = [];
  let saved = 0, kwh = 0;
  for (const d of days) { kwh += d.kwh ?? 0; climb.push(saved += (d.kwh ?? 0) * priceOn(prices, first, d.iso)); }
  const spent = items.reduce((sum, x) => sum + x.amount, 0), done = spent > 0 && saved >= spent;
  const perDay = recent.length < FEWEST ? null : recent.reduce((a, b) => a + b, 0) / recent.length * priceOn(prices, first, days.at(-1)!.iso);
  return { spent, saved, kwh, missing: days.length - 1 - known.length, perDay, over: recent.length, done, climb, at: spent > 0 && !done && perDay ? t + (spent - saved) / perDay * DAY : null };
}
