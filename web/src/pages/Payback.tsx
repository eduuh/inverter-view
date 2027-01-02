import { use, useId, useState, type ReactNode } from "react";
import { DAY, DM, kwh, now, useEvery, useHere, useLoad, type Colour, type Energies, type Site, type System } from "../core";
import { SignedOut } from "../core/control";
import { PricesContext, payback, priceOn, readCosts, saveCosts, type Costs, type Payback as Sum, type SavedDay } from "../core/costs";
import { HereContext } from "../core/system";
import { Icon, type IconName } from "../components/icons";
import { Legend } from "../components/Legend";
import { LineChart } from "../components/LineChart";
import { Chip, Panel, Part } from "../components/ui";
import { free, knowsFree, money } from "./Today";

/** Whether the savings of this site can be said at all. */
export const pays = (site: Site) => site.config.tariff != null && site.systems.some(s => knowsFree(s.driver));
const YEAR = { ...DM, year: "numeric" } as const, LONGEST = 100 * 365 * DAY;

/** For the demo, which has no service to keep them. */
const EXAMPLE: [daysAgo: number, what: string, amount: number][] = [[75, "Panels", 52000], [70, "Inverter", 38000], [70, "Battery", 85000], [60, "Mounting, cables and labour", 24000]];

export const AllPayback = ({ site }: { site: Site }) => <HereContext value={{ site: site.config, clock: site.clock, system: site.systems[0]!, all: site.systems, live: null, fail: console.error }}><Payback /></HereContext>;

/** What the whole site cost, what it has saved, and when the one has paid for the other. */
export function Payback() {
  const { site, clock, system, all } = useHere(), { prices, first, setPrices } = use(PricesContext), { control } = site, { symbol } = site.tariff!;
  const systems = (all ?? [system]).filter(s => knowsFree(s.driver)), example = !control && systems.every(s => s.demo);
  // undefined: not known yet. null: nothing keeps them here.
  const [costs, setCosts] = useState<Costs | null | undefined>(() => control ? undefined : example ? { version: 1, prices, items: EXAMPLE.map(([ago, what, amount]) => ({ at: clock.iso(clock.addDays(now(), -ago)), what, amount })) } : null);
  const [out, setOut] = useState(false), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false);
  const keep = (found: Costs | null) => { setCosts(found); setOut(false); setFailed(false); if (found) setPrices(found.prices); };
  const load = async () => {
    if (!control) return;
    try { keep(await readCosts(control)); }
    catch (error) { if (error instanceof SignedOut) { setCosts(undefined); setOut(true); } else { console.error(error); setFailed(true); } }
  };
  useEvery(60, () => { if (!busy) void load(); }, []);
  const save = async (change: Partial<Costs>) => {
    const asked = { ...costs!, ...change };
    setBusy(true);
    try { keep(control ? await saveCosts(control, asked) : { ...asked, items: asked.items.toSorted((a, b) => a.at < b.at ? -1 : 1), prices: asked.prices.toSorted((a, b) => a.from < b.from ? -1 : 1) }); }
    catch (error) { await load(); throw error; }
    finally { setBusy(false); }
  };

  const got = useLoad(() => readSaved(systems, site.payback?.since, clock), [], 900), days = got?.days;
  const t = now(), today = clock.iso(t), price = priceOn(prices, first, today), sum = days && payback(days, { items: costs?.items ?? [], prices }, first, t);
  const cash = (v: number) => `${symbol} ${money(v, site)}`, each = (v: number) => `${symbol} ${v.toLocaleString(site.locale ?? "en-GB", { maximumFractionDigits: 2 })}`;
  const spent = sum && costs && costs.items.length > 0 ? sum.spent : null;
  const tile = (title: string, value: string, below: ReactNode, icon: IconName, colour: Colour = "ink-2") =>
    <div key={title}><dt><Icon name={icon} colour={colour} />{title}</dt><dd>{value}</dd><p>{below}</p></div>;
  const paidBack = (sum: Sum | null | undefined, spent: number | null) => !sum || spent == null ? ["–", costs ? "Known once the costs are in" : ""] : sum.done ? ["Paid back", `${cash(sum.saved - sum.spent)} more than it cost`]
    : sum.perDay == null ? ["–", "Known after a week of readings"] : sum.at == null || sum.at - t > LONGEST ? ["–", "Not at what it saves now"]
    : [clock.format(sum.at, { month: "short", year: "numeric" }), `${span(sum.at - t)} more, at ${cash(sum.perDay)} a day as on the last ${sum.over} days`];
  const until = paidBack(sum, spent);
  const nameOf = (id?: string) => systems.find(s => s.config.id === id)?.config.name ?? "Shared", several = systems.length > 1;
  const byInverter = several && got ? systems.map((s, i) => {
    const items = costs?.items.filter(x => x.system === s.config.id) ?? [], own = got.own[i], sum = own && payback(own, { items, prices }, first, t), spent = sum && items.length ? sum.spent : null;
    return { id: s.config.id, name: s.config.name, sum, spent, since: own?.find(d => d.kwh != null)?.at, until: paidBack(sum, spent) };
  }) : [];
  const shared = several ? costs?.items.filter(x => !systems.some(s => s.config.id === x.system)) ?? [] : [];

  const start = days && Math.min(days[0]!.at, ...costs?.items.map(x => clock.parse(x.at)) ?? []), end = clock.addDays(t, 1);
  const spending = days && spent != null ? dayEnds(start!, end, clock).map((at): [number, number] => [at, costs!.items.reduce((total, x) => clock.parse(x.at) < at ? total + x.amount : total, 0)]) : null;
  const rows = days && sum ? days.map((d, i) => ({ ...d, money: sum.climb[i]! - (sum.climb[i - 1] ?? 0) })) : [];
  const months = [...new Set(rows.map(d => clock.monthStart(d.at)))].toReversed().map(at => [at, rows.filter(d => clock.monthStart(d.at) === at)] as const);

  return <div className="stack" style={{ marginTop: 20 }}>
    <Panel title="Payback" className="clip" side={example ? <Chip colour="ink-2">Example costs</Chip> : undefined}>
      <dl className="today">
        {tile("Spent", spent == null ? "–" : cash(spent), costs ? costs.items.length ? `${costs.items.length} ${costs.items.length === 1 ? "cost" : "costs"}` : "Add what it cost below" : out ? "Sign in to see it" : "", "money")}
        {tile("Saved so far", sum ? cash(sum.saved) : "–", sum && `${kwh(sum.kwh)} kWh not bought since ${clock.format(days![0]!.at, YEAR)}`, "solar", "solar")}
        {tile("Still to get back", sum && spent != null ? cash(Math.max(0, spent - sum.saved)) : "–", sum && spent != null && spent > 0 && <><Part percent={Math.min(100, sum.saved / spent * 100)} colour="good" />{(Math.min(100, sum.saved / spent * 100)).toFixed(sum.saved / spent < .1 ? 1 : 0)}% is back</>, "clock")}
        {tile(sum?.done ? "Since then" : "Paid back by", until[0]!, until[1], "calendar")}
      </dl>
      {got && got.missing.length > 0 && <p className="note">This is without {got.missing.join(" and ")}, which could not be read.</p>}
      {sum && sum.missing > 0 && <p className="note">{sum.missing} {sum.missing === 1 ? "day has" : "days have"} no usable readings and {sum.missing === 1 ? "counts" : "count"} as nothing saved, so the real figure is a little higher.</p>}
      {failed && <p className="note" role="status">The costs could not be read.</p>}
      {out && control && <p className="note"><a href={control.signIn + encodeURIComponent(location.href)}>Sign in to see and change the costs</a></p>}
      {costs === null && <p className="note">{control ? "The service behind the settings does not keep costs yet. It needs its newer version." : "Costs need the service that changes the settings."}</p>}
    </Panel>

    {byInverter.length > 0 && <Panel title="By inverter"><div className="scroll" role="region" tabIndex={0} aria-label="By inverter"><table>
      <thead><tr><th>Inverter</th><th>Spent</th><th>Saved</th><th>Counted from</th><th>Still to get back</th><th>Paid back by</th></tr></thead>
      <tbody>{byInverter.map(({ id, name, sum, spent, since, until }) => <tr key={id}><td>{name}</td><td>{spent == null ? "–" : cash(spent)}</td><td>{sum ? cash(sum.saved) : "–"}</td><td>{since == null ? "–" : clock.format(since, YEAR)}</td><td>{sum && spent != null ? cash(Math.max(0, spent - sum.saved)) : "–"}</td><td>{until[0]}{until[1] && <div className="hint" style={{ maxWidth: "none" }}>{until[1]}</div>}</td></tr>)}</tbody>
    </table></div>{shared.length > 0 && <p className="note">{cash(shared.reduce((a, x) => a + x.amount, 0))} of shared costs is in the total above, but not with any one inverter.</p>}</Panel>}

    <Panel title="Spent and saved" side={<Legend name="payback" entries={[...spending ? [["Spent", "ink-2"] as [string, Colour]] : [], ["Saved", "good"]]} />}>
      <LineChart t0={start ?? t - 30 * DAY} t1={end} step={DAY} height={240} zero area="Saved" legend="payback" format={cash} axis={v => money(v, site)}
        series={days && sum && [...spending ? [{ name: "Spent", colour: "ink-2" as Colour, points: spending }] : [], { name: "Saved", colour: "good" as Colour, points: days.map((d, i): [number, number] => [clock.addDays(d.at, 1), sum.climb[i]!]) }]} />
    </Panel>

    {costs && <div className="grid two">
      <Panel title="Costs">
        <Table label="Costs" head={["Date", "What", ...several ? ["For"] : [], "Amount"]} empty="Nothing yet." locked={busy} rows={costs.items.map(x => [clock.format(clock.parse(x.at), YEAR), x.what, ...several ? [nameOf(x.system)] : [], cash(x.amount)])} remove={i => save({ items: costs.items.filter((_, k) => k !== i) })} />
        <Add today={today} date="Date" value="Amount" unit={symbol} what="What for" choices={several ? systems.map(s => [s.config.id, s.config.name]) : undefined} hint="Below 0 for money that came back, such as something you sold." good={v => v !== 0 && Math.abs(v) <= 1e9} locked={busy}
          add={(at, amount, what, system) => save({ items: [...costs.items, { at, what, amount, ...system ? { system } : {} }] })} />
      </Panel>
      <Panel title="Price of a unit" side={<Chip colour="ink-2">{each(price)} now</Chip>}>
        <Table label="Prices" head={["From", "Per kWh"]} empty={`${each(first)}, from the site's own settings.`} locked={busy} rows={costs.prices.map(x => [clock.format(clock.parse(x.from), YEAR), each(x.perKwh)])} remove={i => save({ prices: costs.prices.filter((_, k) => k !== i) })} />
        <Add today={today} date="From" value="Per kWh" unit={symbol} hint={`What you paid, over the units you got for it.${costs.prices.length ? ` Before the first one it is ${each(first)}.` : ""}`} good={v => v > 0 && v <= 1e6} locked={busy}
          add={(from, perKwh) => save({ prices: [...costs.prices.filter(p => p.from !== from), { from, perKwh }] })} />
      </Panel>
    </div>}

    {months.length > 0 && <Panel title="Saved by month"><div className="scroll" role="region" tabIndex={0} aria-label="Saved by month"><table>
      <thead><tr><th>Month</th><th>Not bought</th><th>Saved</th><th>Days counted</th></tr></thead>
      <tbody>{months.map(([at, list]) => <tr key={at}><td>{clock.format(at, { month: "long", year: "numeric" })}</td><td>{kwh(list.reduce((a, d) => a + (d.kwh ?? 0), 0))} kWh</td><td>{cash(list.reduce((a, d) => a + d.money, 0))}</td><td>{list.filter(d => d.kwh != null).length} of {list.length}</td></tr>)}</tbody>
    </table></div><p className="note">Saved is the power the house used that did not come through the inverters from the grid, at the price of that day. {prices.length ? "" : `That is ${each(first)} a unit for all of them.`}</p></Panel>}
  </div>;
}

const span = (seconds: number) => { const months = Math.max(1, Math.round(seconds / DAY / 30.44)), years = Math.round(months / 1.2) / 10; return months < 24 ? `${months} ${months === 1 ? "month" : "months"}` : `${years} years`; };
type Clock = Site["clock"];
function dayEnds(from: number, to: number, clock: Clock) {
  const out: number[] = [];
  for (let d = clock.addDays(from, 1); d <= to; d = clock.addDays(d, 1)) out.push(d);
  return out;
}

/** A day on which the house used next to nothing saved nothing. That is known, unlike a day without readings. */
const ofDay = (e: Energies) => free(e) ?? (e.used != null && e.grid != null ? 0 : null);

/** What every day saved, all inverters together. A day that only some of them know counts with those. */
async function readSaved(systems: System[], since: string | undefined, clock: Clock): Promise<{ days: SavedDay[]; /** For each system. null: it could not be read. */ own: (SavedDay[] | null)[]; missing: string[] }> {
  const t = now(), today = clock.midnight(t), from = Math.min(today, since ? clock.parse(since) : Math.min(...systems.map(s => s.since))), ends = dayEnds(from, today, clock);
  const each = await Promise.all(systems.map(async ({ source }) => {
    try {
      const [past, so] = await Promise.all([ends.length ? source.days(ends) : null, source.energy(Math.max(60, t - today), t)]);
      return [...ends.map(end => past!.unusable.has(end) ? null : ofDay({ used: past!.energy.used.get(end), grid: past!.energy.grid.get(end) })), ofDay(so)];
    } catch (error) { console.error(error); return null; }
  }));
  if (each.every(x => !x)) throw new Error("No inverter's savings could be read.");
  const starts = [...ends.map(end => clock.addDays(end, -1)), today].map(at => ({ at, iso: clock.iso(at) }));
  return { missing: systems.filter((_, i) => !each[i]).map(s => s.config.name), own: each.map(x => x && starts.map((d, i) => ({ ...d, kwh: x[i]! }))), days: starts.map((d, i) => {
    const known = each.flatMap(x => x?.[i] ?? []);
    return { ...d, kwh: known.length ? known.reduce((a, b) => a + b, 0) : null };
  }) };
}

/** The one column of words, which may take several lines. */
const NAME = { whiteSpace: "normal", textAlign: "left" } as const;
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

function Table({ label, head, rows, empty, locked, remove }: { label: string; head: string[]; rows: string[][]; empty: string; locked: boolean; remove(i: number): Promise<void> }) {
  const [sure, setSure] = useState<string | null>(null), [bad, setBad] = useState("");
  const go = async (i: number) => {
    const row = rows[i]!.join();   // not its place: the list can change before the second press
    if (sure !== row) return setSure(row);
    setSure(null); setBad("");
    try { await remove(i); } catch (error) { setBad(reason(error)); }
  };
  if (!rows.length) return <p className="note">{empty}</p>;
  return <><div className="scroll" role="region" tabIndex={0} aria-label={label} style={{ maxHeight: 360 }}><table>
    <thead><tr>{head.map(h => <th key={h} style={h === "What" ? NAME : undefined}>{h}</th>)}<th><span className="sr">Remove</span></th></tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k} style={head[k] === "What" ? NAME : undefined}>{c}</td>)}<td><button disabled={locked} aria-label={`${sure === r.join() ? "Really remove" : "Remove"} ${r.join(", ")}`} onClick={() => void go(i)}>{sure === r.join() ? "Really remove" : "Remove"}</button></td></tr>)}</tbody>
  </table></div>{bad && <p className="note" role="status">{bad}</p>}</>;
}

function Add({ today, date, value, unit, what, choices, hint, good, locked, add }: { today: string; date: string; value: string; unit: string; /** Left out: nothing to name. */ what?: string; /** Ids and names of the inverters it can be for. */ choices?: [string, string][]; hint: string; good(value: number): boolean; locked: boolean; add(at: string, value: number, what: string, system: string): Promise<void> }) {
  const id = useId(), [at, setAt] = useState(today), [typed, setTyped] = useState(""), [name, setName] = useState(""), [system, setSystem] = useState(""), [said, setSaid] = useState("");
  const ready = /^2\d{3}-\d\d-\d\d$/.test(at) && at <= today && typed.trim() !== "" && Number.isFinite(+typed) && good(+typed) && (!what || name.trim() !== "");
  const go = async () => {
    setSaid("");
    try { await add(at, +typed, name.trim(), system); setTyped(""); setName(""); setSaid("Saved."); } catch (error) { setSaid(reason(error)); }
  };
  const field = (label: string, input: ReactNode, key: string) => <div key={key}><label className="hint" htmlFor={`${id}-${key}`} style={{ display: "block" }}>{label}</label>{input}</div>;
  return <form className="options" style={{ marginTop: 14, alignItems: "flex-end" }} noValidate onSubmit={e => { e.preventDefault(); if (ready && !locked) void go(); }}>
    {what && field(what, <input id={`${id}-what`} maxLength={60} value={name} onChange={e => { setName(e.target.value); setSaid(""); }} />, "what")}
    {choices && field("Inverter", <select id={`${id}-system`} value={system} onChange={e => { setSystem(e.target.value); setSaid(""); }}><option value="">Shared</option>{choices.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>, "system")}
    {field(date, <input id={`${id}-at`} type="date" min="2000-01-01" max={today} value={at} onChange={e => { setAt(e.target.value); setSaid(""); }} />, "at")}
    {field(`${value} (${unit})`, <input id={`${id}-value`} type="number" inputMode="decimal" step="any" style={{ width: 130 }} value={typed} onChange={e => { setTyped(e.target.value); setSaid(""); }} />, "value")}
    <div className="ask"><button className="main" disabled={!ready || locked} style={{ opacity: ready && !locked ? 1 : .45 }}>Add</button></div>
    <p className="hint" style={{ flex: "1 1 100%" }}>{hint}</p>
    {said && <p className="note" role="status" style={{ margin: 0 }}>{said}</p>}
  </form>;
}
