/**
 * The order simulator. One pass over the candles, oldest to newest:
 *
 *   open of a candle   orders decided on the previous close are filled here
 *   inside a candle    the stop and target are checked against the high and low
 *   close of a candle  the trailing stop moves, then exits and entries are decided
 *
 * A decision made on a close is never filled before the next open, so no rule can use a
 * price it could not have known.
 */
import type { Bars } from './bars';
import { chargeOrder, noParts, type ChargeParts, type Charges } from './markets';

type Col = Float64Array;

export type ExitReason = 'Stop-loss' | 'Trailing stop' | 'Target' | 'Original’s trail' | 'Exit signal' | 'Opposite signal' | 'Session end' | 'Time limit' | 'Still open';

export interface Trade {
    /** The side really traded: 1 bought, -1 sold. */
    side: 1 | -1;
    /** Candle whose close gave the signal. */
    signalIdx: number;
    entryIdx: number;
    exitIdx: number;
    entryTime: number;
    exitTime: number;
    entry: number;
    exit: number;
    qty: number;
    /** Stop and target set at entry (NaN = none). */
    stop: number;
    target: number;
    gross: number;
    costs: number;
    net: number;
    /** Net result as a multiple of the money first put at risk. In a mirrored run: of the original trade's risk. */
    r: number;
    /** Net result as % of the position's value. */
    pct: number;
    bars: number;
    reason: ExitReason;
    /** Stop and target were both inside the exit candle. */
    unclear: boolean;
}

export type SizingMode = 'risk' | 'equity' | 'cash' | 'qty';
export interface Sizing {
    /** risk: % of capital lost if the stop is hit. equity: % of capital per trade. cash: fixed money. qty: fixed quantity. */
    mode: SizingMode;
    value: number;
    /** Largest position as a multiple of capital. */
    maxLev: number;
}

export interface SimInput {
    goLong: Col | null;
    goShort: Col | null;
    exitLong: Col | null;
    exitShort: Col | null;
    /** Distances from the entry price. */
    stopL: Col;
    stopS: Col;
    tgtL: Col | null;
    tgtS: Col | null;
    trail: Col | null;
    /** Profit (in multiples of the first risk) before the trailing stop starts. */
    trailStart: number;
    /** Close after this many candles. 0 = no limit. */
    maxBars: number;
    onOpposite: 'reverse' | 'exit' | 'ignore';
    /** 1 where a new trade may be opened on the next candle. */
    canEnter: Uint8Array;
    /** 1 where an open trade must be closed on the next candle. Null = trades may run overnight. */
    mustExit: Uint8Array | null;
    /**
     * 1 on a day's last candle, for same-day strategies. An order left waiting there expires, and a trade
     * still open is closed at that candle's close: the day ended sooner than planned (a short session, or
     * missing candles), and holding it until morning would not be the same strategy.
     */
    dayEnd: Uint8Array | null;
    sizing: Sizing;
    capital: number;
    charges: Charges;
    /** Smallest price step. */
    tick: number;
    qtyStep: number;
    /** Money per 1.0 of price per unit of quantity. */
    pointValue: number;
    /**
     * When one candle touches both stop and target: 'worst' counts the stop first,
     * 'path' guesses the route the way TradingView does (toward the nearer extreme first).
     */
    intrabar: 'worst' | 'path';
    /**
     * Take the other side of every trade. The rules, levels and timing stay those of the original trade;
     * only the position is the opposite one. Where the original is stopped out, this one takes its
     * profit, and where the original reaches its target, this one is stopped out.
     */
    mirror?: boolean;
}

export interface SimResult {
    trades: Trade[];
    /** The trade still running when the data ends. Never counted in the statistics. */
    open: Trade | null;
    /** Capital at each candle's close, open trades marked to market. Index 0 = candle `from`. */
    equity: Col;
    from: number;
    to: number;
    parts: ChargeParts;
    /** Levels in force on each candle, for the chart (NaN when flat). Only with `detail`. */
    stopLine: Col | null;
    targetLine: Col | null;
    /** Signals skipped because the account could not afford the smallest order. */
    tooSmall: number;
    /** Trades whose candle held both stop and target. */
    unclear: number;
    /** Capital ran out. */
    ruined: boolean;
}

export function simulate(b: Bars, p: SimInput, from = 0, to = b.n, detail = false): SimResult {
    const { open, high, low, close, time } = b;
    const { tick, qtyStep, pointValue: pv, charges, sizing, capital } = p;
    const slip = (charges.slippagePct + charges.spreadPct / 2) / 100;
    const worst = p.intrabar === 'worst';
    // `pos` below is always the original trade's side. `way` turns it into the side really held.
    const mirror = p.mirror === true;
    const way = mirror ? -1 : 1;
    const EPS = 1e-4;
    const near = (x: number): number => (tick > 0 ? Math.round(x / tick) * tick : x);
    // Order prices sit on the price grid, rounded away from the market.
    const down = (x: number): number => (tick > 0 ? Math.floor(x / tick + EPS) * tick : x);
    const up = (x: number): number => (tick > 0 ? Math.ceil(x / tick - EPS) * tick : x);
    const steps = (d: number): number => (tick > 0 ? Math.max(1, Math.round(d / tick)) * tick : d);

    const trades: Trade[] = [];
    const equity = new Float64Array(Math.max(0, to - from));
    const parts = noParts();
    const stopLine = detail ? new Float64Array(b.n).fill(NaN) : null;
    const targetLine = detail ? new Float64Array(b.n).fill(NaN) : null;
    let tooSmall = 0;
    let unclearCount = 0;
    let ruined = false;

    let cash = capital;
    let pos: 0 | 1 | -1 = 0;
    let qty = 0;
    let entry = 0;
    let entryIdx = 0;
    let signalIdx = 0;
    let stop = NaN;
    let target = NaN;
    let firstStop = NaN;
    let risk = 0;
    let best = 0;
    let trailed = false;
    let entryCost = 0;

    let nextDir: 0 | 1 | -1 = 0;
    let nextQty = 0;
    let nextStop = 0;
    let nextTarget = NaN;
    let nextSignal = 0;
    let nextExit: ExitReason | '' = '';

    const makeTrade = (i: number, px: number, reason: ExitReason, exitCost: number, unclear: boolean): Trade => {
        const gross = pos * way * (px - entry) * qty * pv;
        const costs = entryCost + exitCost;
        const net = gross - costs;
        return {
            side: (pos * way) as 1 | -1,
            signalIdx,
            entryIdx,
            exitIdx: i,
            entryTime: time[entryIdx]!,
            exitTime: time[i]!,
            entry,
            exit: px,
            qty,
            stop: mirror ? target : firstStop,
            target: mirror ? firstStop : target,
            gross,
            costs,
            net,
            r: risk > 0 ? net / (risk * qty * pv) : 0,
            pct: (net / (entry * qty * pv)) * 100,
            bars: i - entryIdx,
            reason,
            unclear,
        };
    };

    /** Close the position. Market and stop orders pay slippage; a resting target order doesn't. */
    const exitAt = (i: number, price: number, market: boolean, reason: ExitReason, unclear = false): void => {
        const px = market ? near(price * (1 - pos * way * slip)) : price;
        if (market) parts.slippage += Math.abs(price - px) * qty * pv;
        const cost = chargeOrder(charges, px * qty * pv, pos * way < 0, parts);
        const t = makeTrade(i, px, reason, cost, unclear);
        trades.push(t);
        cash += t.gross - cost;
        if (unclear) unclearCount++;
        pos = 0;
    };

    for (let i = from; i < to; i++) {
        const o = open[i]!;
        const h = high[i]!;
        const l = low[i]!;
        const c = close[i]!;

        // ── open: fill what the last close decided ──
        if (pos && (nextExit || (nextDir && nextDir !== pos))) exitAt(i, o, true, nextExit || 'Opposite signal');
        nextExit = '';
        if (nextDir && !pos) {
            pos = nextDir;
            qty = nextQty;
            entry = near(o * (1 + pos * way * slip));
            parts.slippage += Math.abs(entry - o) * qty * pv;
            entryCost = chargeOrder(charges, entry * qty * pv, pos * way > 0, parts);
            cash -= entryCost;
            entryIdx = i;
            signalIdx = nextSignal;
            risk = steps(nextStop);
            stop = firstStop = entry - pos * risk;
            target = nextTarget === nextTarget ? entry + pos * steps(nextTarget) : NaN;
            best = entry;
            trailed = false;
        }
        nextDir = 0;

        // ── inside the candle: stop and target ──
        if (pos) {
            if (stopLine) {
                stopLine[i] = mirror ? target : stop;
                targetLine![i] = mirror ? stop : target;
            }
            const fresh = entryIdx === i;
            // A stop fills at the market and slips; a target is a waiting order and doesn't. In a mirrored
            // trade the original's stop is the target, so the two change places here.
            const why: ExitReason = mirror ? (trailed ? 'Original’s trail' : 'Target') : trailed ? 'Trailing stop' : 'Stop-loss';
            const goal: ExitReason = mirror ? 'Stop-loss' : 'Target';
            const against = pos > 0 ? l : h;
            const favour = pos > 0 ? h : l;
            if (!fresh && pos * (o - stop) <= 0) exitAt(i, o, !mirror, why);
            else if (!fresh && pos * (o - target) >= 0) exitAt(i, o, mirror, goal);
            else {
                const hitStop = pos * (against - stop) <= 0;
                const hitTarget = pos * (favour - target) >= 0;
                if (hitStop && hitTarget) {
                    const highFirst = Math.abs(h - o) <= Math.abs(o - l);
                    // The careful choice is whichever level loses for the side really held.
                    const targetFirst = worst ? mirror : highFirst === pos > 0;
                    if (targetFirst) exitAt(i, target, mirror, goal, true);
                    else exitAt(i, stop, !mirror, why, true);
                } else if (hitStop) exitAt(i, stop, !mirror, why);
                else if (hitTarget) exitAt(i, target, mirror, goal);
            }
        }

        // ── close: move the trailing stop, then decide the next step ──
        if (pos) {
            best = pos > 0 ? Math.max(best, h) : Math.min(best, l);
            if (p.trail && pos * (best - entry) >= p.trailStart * risk) {
                const d = p.trail[i]!;
                if (d > 0) {
                    const lvl = pos > 0 ? down(best - d) : up(best + d);
                    if (pos * (lvl - stop) > 0) {
                        stop = lvl;
                        trailed = true;
                    }
                }
            }
        }
        const over = p.dayEnd !== null && p.dayEnd[i] === 1;
        if (over && pos) exitAt(i, c, true, 'Session end');
        const eq = pos ? cash + pos * way * (c - entry) * qty * pv : cash;
        equity[i - from] = eq;
        if (eq <= 0) {
            // Nothing left to trade with: close and stop.
            if (pos) exitAt(i, c, true, 'Stop-loss');
            equity.fill(Math.max(0, cash), i - from);
            ruined = true;
            break;
        }
        if (i === to - 1) break;
        if (over) continue;

        if (pos) {
            const x = pos > 0 ? p.exitLong : p.exitShort;
            if (x && x[i]) nextExit = 'Exit signal';
            else if (p.maxBars > 0 && i - entryIdx + 1 >= p.maxBars) nextExit = 'Time limit';
            else if (p.mustExit && p.mustExit[i]) nextExit = 'Session end';
        }
        const wantL = p.goLong !== null && p.goLong[i] === 1;
        const wantS = p.goShort !== null && p.goShort[i] === 1;
        if (wantL === wantS) continue;
        const dir = wantL ? 1 : -1;
        if (pos === dir) continue;
        if (pos && p.onOpposite !== 'reverse') {
            if (p.onOpposite === 'exit' && !nextExit) nextExit = 'Opposite signal';
            continue;
        }
        if (!p.canEnter[i]) continue;
        const sd = (wantL ? p.stopL : p.stopS)[i]!;
        const tcol = wantL ? p.tgtL : p.tgtS;
        const td = tcol ? tcol[i]! : NaN;
        if (!(sd > 0) || (tcol && !(td > 0))) continue;
        let q: number;
        if (sizing.mode === 'risk') q = (eq * sizing.value) / 100 / (sd * pv);
        else if (sizing.mode === 'equity') q = (eq * sizing.value) / 100 / (c * pv);
        else if (sizing.mode === 'cash') q = sizing.value / (c * pv);
        else q = sizing.value;
        q = Math.min(q, (eq * sizing.maxLev) / (c * pv));
        q = Math.floor(q / qtyStep + 1e-9) * qtyStep;
        if (!(q > 0)) {
            tooSmall++;
            continue;
        }
        nextDir = dir;
        nextQty = q;
        nextStop = sd;
        nextTarget = td;
        nextSignal = i;
    }

    let still: Trade | null = null;
    if (pos && to > from) still = makeTrade(to - 1, close[to - 1]!, 'Still open', 0, false);
    return { trades, open: still, equity, from, to, parts, stopLine, targetLine, tooSmall, unclear: unclearCount, ruined };
}
