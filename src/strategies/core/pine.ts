/** Prints a strategy configuration as a TradingView Pine Script v6 strategy. */
import { program, ruleParams, signalSides, type StrategyConfig } from './config';
import { entryRules, exitRules, num, riskLabels, sidesOf, titleOf } from './describe';
import { LIB } from './library';
import { walk, type Node, type Stmt } from './lang';
import { clock, flatPct, hoursOn, tfEach, type Charges, type Exchange } from './markets';
import type { StrategyDef } from './types';

const LEVEL: Record<string, number> = { or: 2, and: 3, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 };

/** Print an expression with only the brackets it needs. */
export function printExpr(n: Node, outer = 0): string {
    const wrap = (s: string, lvl: number): string => (lvl < outer ? `(${s})` : s);
    switch (n.k) {
        case 'num':
            return n.s;
        case 'str':
            return `"${n.v}"`;
        case 'id':
            return n.name;
        case 'un':
            return wrap(n.op === 'not' ? `not ${printExpr(n.a, 8)}` : `-${printExpr(n.a, 8)}`, 8);
        case 'bin': {
            const p = LEVEL[n.op]!;
            return wrap(`${printExpr(n.a, p)} ${n.op} ${printExpr(n.b, p + 1)}`, p);
        }
        case 'if':
            return wrap(`${printExpr(n.c, 2)} ? ${printExpr(n.a, 1)} : ${printExpr(n.b, 1)}`, 1);
        case 'hist':
            return `${printExpr(n.a, 9)}[${printExpr(n.n)}]`;
        case 'call': {
            if (n.name === 'htf') {
                const [tf, body] = n.args as [Node, Node];
                // One candle back with lookahead on is Pine's own recipe for reading only finished candles.
                const back: Node = body.k === 'hist' && body.n.k === 'num' ? { k: 'hist', a: body.a, n: { k: 'num', v: body.n.v + 1, s: String(body.n.v + 1) } } : { k: 'hist', a: body, n: { k: 'num', v: 1, s: '1' } };
                return `request.security(syminfo.tickerid, ${printExpr(tf)}, ${printExpr(back)}, lookahead = barmerge.lookahead_on)`;
            }
            if (n.name === 'pair') return `request.security(otherSymbol, timeframe.period, ${printExpr(n.args[0]!)})`;
            return `${n.name}(${n.args.map((a) => printExpr(a)).join(', ')})`;
        }
    }
}

function printStmt(s: Stmt): string {
    if (!s.expr) return `// ${s.comment}`;
    const left = s.tuple ? `[${s.names.join(', ')}]` : s.names[0]!;
    return `${left} = ${printExpr(s.expr)}${s.comment ? ` // ${s.comment}` : ''}`;
}

const hhmm = (min: number): number => Math.floor(min / 60) * 100 + (min % 60);
const q = (s: string): string => `"${s.replace(/"/g, "'")}"`;
const fl = (v: number): string => (Number.isInteger(v) ? `${v}.0` : num(v, 6));

/** Names the order section uses. A strategy's own rules must not define any of them. */
export const TAKEN = ['posSize', 'avgPrice', 'justIn', 'sgn', 'firstRisk', 'stopNow', 'goalNow', 'bestPrice', 'stopTicks', 'goalTicks', 'shutMin', 'closing', 'canEnter', 'qtyLong', 'qtyShort', 'fromClock', 'toClock', 'outClock', 'riskPct', 'sizePct', 'sizeCash', 'sizeQty', 'maxLev', 'qtyStep', 'trailStart', 'maxCandles', 'otherSymbol'];

export interface PineOptions {
    ex: Exchange;
    charges: Charges;
    capital: number;
    qtyStep: number;
    /** A recent price and the price step, to turn percentages into ticks. */
    price: number;
    tick: number;
    /** Second market for pair strategies, as a TradingView symbol. */
    pairSymbol?: string;
    /** Name of the saved version, shown in the header. */
    version?: string;
}

const PLOT = ['#d98a00', '#4c8dff', '#d9608f', '#1f9fb0', '#a07be8'];

export function toPine(d: StrategyDef, c: StrategyConfig, o: PineOptions): string {
    const prog = program(d, c);
    const params = ruleParams(c);
    const sides = sidesOf(d, c);
    // Buy and sell signals in use, and the side taken on each. An anti strategy takes the other one.
    const signals = signalSides(d, c);
    const longs = signals !== 'short';
    const shorts = signals !== 'long';
    const swap = c.anti === 'swap';
    const taken = (up: boolean): boolean => (c.anti ? !up : up);
    const word = (up: boolean): 'Long' | 'Short' => (up ? 'Long' : 'Short');
    /** The trade that a buy (or sell) signal opened is running. */
    const running = (up: boolean): string => `posSize ${taken(up) ? '>' : '<'} 0`;
    const shut = (up: boolean, why: string): string => `    strategy.close("${word(taken(up))}", comment = "${why}")`;

    // What the rules mention decides which inputs, clock values and helpers are printed.
    const used = new Set<string>();
    const calls = new Set<string>();
    for (const s of prog) {
        if (s.expr) {
            walk(s.expr, (n) => {
                if (n.k === 'id') used.add(n.name);
                if (n.k === 'call') calls.add(n.name);
            });
        }
    }
    for (const f of [...calls]) for (const need of LIB[f]?.needs ?? []) used.add(need);
    const defines = new Set(prog.flatMap((s) => s.names));
    const clash = TAKEN.find((n) => defines.has(n) || d.params.some((p) => p.key === n));
    if (clash) throw new Error(`${d.id} uses the name "${clash}", which the exported script needs for its orders`);

    const h = hoursOn(o.ex, Date.now());
    const exitBy = h ? Math.min(c.exitBy, h.close - c.tf) : c.exitBy;
    const start = h ? Math.max(c.start, h.open) : c.start;
    const orderValue = o.capital * c.sizing.maxLev;
    const commission = flatPct(o.charges, orderValue);
    const slipTicks = o.tick > 0 ? Math.round((((o.charges.slippagePct + o.charges.spreadPct / 2) / 100) * o.price) / o.tick) : 0;

    const L: string[] = [];
    const add = (...x: string[]): void => void L.push(...x);
    const head = (t: string): void => add('', `// ── ${t} ${'─'.repeat(Math.max(3, 70 - t.length))}`);

    add('//@version=6');
    add(`// ${d.id} · ${titleOf(d, !!c.anti)}${o.version && o.version !== 'Original' ? ` (${o.version})` : ''}`);
    if (c.anti) add('// Trades against every signal: it sells where the original buys and buys where the original sells.');
    add(`// ${c.anti ? 'The original: ' : ''}${d.idea}`, '//');
    for (const s of sides) {
        add(`// ${s === 'long' ? 'BUY' : 'SELL'} when all of these are true on a closed candle${c.anti ? ` (the original ${s === 'long' ? 'sells' : 'buys'} here)` : ''}:`);
        for (const r of entryRules(d, c, s)) add(`//   - ${r}`);
    }
    add('//', '// Leaving a trade:');
    for (const r of exitRules(d, c, sides[0]!)) add(`//   - ${r.label}: ${r.text}`);
    add('//');
    add(`// Use a ${tfEach(c.tf)} chart. Signals use closed candles only and fill on the next open, so the script`);
    add('// does not repaint and never reads future data. Higher timeframes use their last closed candle.');
    add(`// Charges are the average per side for ${o.ex.name}. This is a test tool, not advice: past results`);
    add('// do not promise future ones.');
    add(
        `strategy(${q(`${d.id} ${titleOf(d, !!c.anti)}`)}, overlay = true, initial_capital = ${o.capital}, default_qty_type = strategy.fixed, default_qty_value = 1, commission_type = strategy.commission.percent, commission_value = ${num(commission, 5)}, slippage = ${slipTicks}, margin_long = 0, margin_short = 0, process_orders_on_close = false, calc_on_every_tick = false)`,
    );

    head('Settings');
    for (const p of d.params) {
        if (!used.has(p.key)) continue;
        const v = params[p.key]!;
        if (p.kind === 'int') add(`${p.key} = input.int(${Math.round(v)}, ${q(p.label)}, group = "Strategy")`);
        else if (p.kind === 'float') add(`${p.key} = input.float(${fl(v)}, ${q(p.label)}, step = ${p.step}, group = "Strategy")`);
        else if (p.kind === 'tf') add(`${p.key} = input.timeframe("${v >= 1440 ? 'D' : v}", ${q(p.label)}, group = "Strategy")`);
        else add(`${p.key}Clock = input.int(${hhmm(v)}, ${q(`${p.label} (IST, HHMM)`)}, group = "Strategy")`);
    }
    if (calls.has('pair')) add(`otherSymbol = input.symbol(${q(o.pairSymbol ?? 'BINANCE:ETHUSDT')}, "Second market", group = "Strategy")`);
    const label = riskLabels(d, c);
    const riskInputs: [string, string, boolean][] = [
        ['atrLen', 'ATR period', true],
        ['stopX', label.stopX, false],
        ['targetX', label.targetX, false],
        ['trailX', label.trailX, false],
        ['minReward', label.minReward, false],
        ['fTrend', 'Filter: trend EMA', true],
        ['fAdxMin', 'Filter: least ADX', false],
        ['fVolX', 'Filter: least volume, × average', false],
        ['fAtrLo', 'Filter: least ATR rank, %', false],
        ['fAtrHi', 'Filter: highest ATR rank, %', false],
        ['fMaxCandle', 'Filter: largest candle, × ATR', false],
    ];
    for (const [key, label, int] of riskInputs) {
        if (!used.has(key)) continue;
        const group = key[0] === 'f' && key !== 'fast' ? 'Filters' : 'Risk';
        add(int ? `${key} = input.int(${params[key]}, ${q(label)}, minval = 1, group = "${group}")` : `${key} = input.float(${fl(params[key]!)}, ${q(label)}, minval = 0, step = 0.1, group = "${group}")`);
    }
    if (c.trailX > 0) add(`trailStart = input.float(${fl(c.trailStart)}, ${q(label.trailStart)}, minval = 0, step = 0.5, group = "Risk")`);
    if (c.limit > 0) add(`maxCandles = input.int(${c.limit}, "Close after, candles", minval = 1, group = "Risk")`);
    add(`fromClock = input.int(${hhmm(start)}, "New trades from (IST, HHMM)", group = "Time")`);
    add(`toClock = input.int(${hhmm(c.end)}, "New trades until (IST, HHMM)", group = "Time")`);
    if (c.intraday) add(`outClock = input.int(${hhmm(exitBy)}, "Close trades by (IST, HHMM)", group = "Time")`);
    const s = c.sizing;
    if (s.mode === 'risk') add(`riskPct = input.float(${fl(s.value)}, "Risk per trade, % of capital", minval = 0.01, step = 0.1, group = "Size")`);
    else if (s.mode === 'equity') add(`sizePct = input.float(${fl(s.value)}, "Position, % of capital", minval = 0.1, step = 5, group = "Size")`);
    else if (s.mode === 'cash') add(`sizeCash = input.float(${fl(s.value)}, "Position, money", minval = 1, group = "Size")`);
    else add(`sizeQty = input.float(${fl(s.value)}, "Quantity", minval = 0, group = "Size")`);
    add(`maxLev = input.float(${fl(s.maxLev)}, "Largest position, × capital", minval = 0.1, step = 0.5, group = "Size")`);
    add(`qtyStep = input.float(${num(o.qtyStep, 8)}, "Quantity step", group = "Size")`);

    head('Clock (India time)');
    add('f_min(int v) => int(v / 100) * 60 + v % 100');
    add('shutMin = hour(time_close, "Asia/Kolkata") * 60 + minute(time_close, "Asia/Kolkata")');
    if (used.has('tod')) add('tod = hour(time, "Asia/Kolkata") * 60 + minute(time, "Asia/Kolkata")');
    if (used.has('dow')) add('dow = dayofweek(time, "Asia/Kolkata") - 1');
    if (used.has('newDay')) add('newDay = timeframe.change("D")');
    if (used.has('newWeek')) add('newWeek = timeframe.change("W")');
    if (used.has('tfMin')) add('tfMin = timeframe.in_seconds() / 60');
    if (used.has('dayStart')) add(`dayStart = ${o.ex.always ? 540 : o.ex.hours[0]!.open} // ${clock(o.ex.always ? 540 : o.ex.hours[0]!.open)}`);
    if (used.has('dayEnd')) add(`dayEnd = ${o.ex.always ? 1260 : o.ex.hours[0]!.close} // ${clock(o.ex.always ? 1260 : o.ex.hours[0]!.close)}`);
    for (const p of d.params) if (p.kind === 'clock' && used.has(p.key)) add(`${p.key} = f_min(${p.key}Clock)`);
    if (c.intraday) add('closing = shutMin >= f_min(outClock) or shutMin < math.min(f_min(fromClock), 540)');
    add(`canEnter = shutMin >= f_min(fromClock) and shutMin < f_min(toClock)${c.intraday ? ' and not closing and not session.islastbar' : ''}`);

    const libs = [...calls].filter((f) => LIB[f]);
    if (libs.length) {
        head('Helpers');
        for (const f of libs) add(LIB[f]!.pine);
    }

    head('Rules');
    if (used.has('vwap')) add('vwap = ta.vwap(hlc3)');
    let riskStarted = false;
    for (const st of prog) {
        if (!riskStarted && st.names[0]?.startsWith('stopDist')) {
            riskStarted = true;
            head('Stop, target and final signals');
        }
        add(printStmt(st));
    }

    head('Position size');
    const cap = 'strategy.equity * maxLev / (close * syminfo.pointvalue)';
    add('f_size(float d) =>');
    if (s.mode === 'risk') add('    float want = strategy.equity * riskPct / 100 / (d * syminfo.pointvalue)');
    else if (s.mode === 'equity') add('    float want = strategy.equity * sizePct / 100 / (close * syminfo.pointvalue)');
    else if (s.mode === 'cash') add('    float want = sizeCash / (close * syminfo.pointvalue)');
    else add('    float want = sizeQty');
    add(`    math.floor(math.min(want, ${cap}) / qtyStep + 0.000000001) * qtyStep`);
    add('f_ticks(float d) => math.max(1, math.round(d / syminfo.mintick))');

    head('Orders');
    add('var float stopTicks = na', 'var float goalTicks = na', 'var float firstRisk = na', 'var float stopNow = na', 'var float goalNow = na', 'var float bestPrice = na');
    add('posSize = strategy.position_size', 'avgPrice = strategy.position_avg_price');
    add('justIn = posSize != 0 and (posSize[1] == 0 or posSize * posSize[1] < 0)');
    if (swap) {
        add('// The original trade\'s stop-loss is the target here, and its target is the stop-loss');
        add('if justIn', '    sgn = posSize > 0 ? 1 : -1', '    firstRisk := goalTicks * syminfo.mintick', '    stopNow := avgPrice - sgn * stopTicks * syminfo.mintick', '    goalNow := avgPrice + sgn * firstRisk', '    bestPrice := avgPrice');
    } else add('if justIn', '    sgn = posSize > 0 ? 1 : -1', '    firstRisk := stopTicks * syminfo.mintick', '    stopNow := avgPrice - sgn * firstRisk', '    goalNow := avgPrice + sgn * goalTicks * syminfo.mintick', '    bestPrice := avgPrice');
    if (c.trailX > 0) {
        add(swap ? '// This trade ends where the original\'s trailing stop is hit. That level moves on candle closes only' : '// The trailing stop moves on candle closes only and never backwards');
        // The level trails the highest price under a buy and the lowest price over a sell. With stop and
        // target swapped, that buy is the original's, so the trade really held is the other one.
        const level = swap ? 'goalNow' : 'stopNow';
        const trail = (up: boolean): void => {
            const held = swap ? !up : up;
            const name = word(held);
            add(`if posSize ${held ? '>' : '<'} 0`, `    bestPrice := math.${up ? 'max(bestPrice, high)' : 'min(bestPrice, low)'}`);
            add(`    if ${up ? 'bestPrice - avgPrice' : 'avgPrice - bestPrice'} >= trailStart * firstRisk`);
            add(up ? `        ${level} := math.max(${level}, math.floor((bestPrice - trailDist) / syminfo.mintick + 0.0001) * syminfo.mintick)` : `        ${level} := math.min(${level}, math.ceil((bestPrice + trailDist) / syminfo.mintick - 0.0001) * syminfo.mintick)`);
            add(`    strategy.exit("Exit ${name.toLowerCase()}", "${name}", stop = stopNow, limit = goalNow, comment_loss = "Stop", comment_profit = "${swap ? 'Original stop' : 'Target'}")`);
        };
        const flipped = c.anti === 'same';
        if (flipped ? shorts : longs) trail(true);
        if (flipped ? longs : shorts) trail(false);
    }
    if (longs && defines.has('exitLong')) add(`if ${running(true)} and exitLong`, shut(true, 'Exit signal'));
    if (shorts && defines.has('exitShort')) add(`if ${running(false)} and exitShort`, shut(false, 'Exit signal'));
    if (c.limit > 0) add('if posSize != 0 and bar_index - strategy.opentrades.entry_bar_index(0) + 1 >= maxCandles', '    strategy.close_all(comment = "Time limit")');
    if (c.intraday) {
        add('if posSize != 0 and closing', '    strategy.close_all(comment = "Day end")');
        add('// A short trading day can end before the closing time above: leave on its last candle', 'if posSize != 0 and session.islastbar', '    strategy.close_all(comment = "Day end", immediately = true)');
    }
    if (longs && shorts && c.opp === 'exit') {
        add(`if ${running(true)} and goShort and not goLong`, shut(true, 'Opposite'));
        add(`if ${running(false)} and goLong and not goShort`, shut(false, 'Opposite'));
    }
    const entry = (up: boolean): void => {
        const S = word(up);
        const T = word(taken(up));
        const clash = longs && shorts ? ` and not go${word(!up)}` : '';
        const free = c.opp !== 'reverse' ? 'posSize == 0' : taken(up) ? 'posSize <= 0' : 'posSize >= 0';
        const far = defines.has(`targetDist${S}`);
        const ticks = [`f_ticks(stopDist${S})`, far ? `f_ticks(targetDist${S})` : 'na'];
        const [stop, goal] = swap ? [ticks[1]!, ticks[0]!] : [ticks[0]!, ticks[1]!];
        const orders = [stop !== 'na' ? 'loss = stopTicks' : '', goal !== 'na' ? 'profit = goalTicks' : '', stop !== 'na' ? 'comment_loss = "Stop"' : '', goal !== 'na' ? 'comment_profit = "Target"' : ''].filter(Boolean).join(', ');
        // The least distance usually keeps out a target on the wrong side of the price. Without one, say so.
        const ahead = far && d.target.type === 'level' && !(c.minReward > 0) ? ` and targetDist${S} > 0` : '';
        add(`if go${S}${clash} and canEnter and ${free} and stopDist${S} > 0${ahead}`);
        add(`    qty${T} = f_size(stopDist${S})`);
        add(`    if qty${T} > 0`);
        add(`        stopTicks := ${stop}`);
        add(`        goalTicks := ${goal}`);
        add(`        strategy.entry("${T}", strategy.${T.toLowerCase()}, qty = qty${T})`);
        add(`        strategy.exit("Exit ${T.toLowerCase()}", "${T}", ${orders})`);
    };
    if (longs) entry(true);
    if (shorts) entry(false);

    head('Chart');
    const lines = (text: string | undefined, pane: boolean): void => {
        (text ?? '')
            .split(';')
            .map((x) => x.trim())
            .filter(Boolean)
            .forEach((x, i) => {
                const [name, title] = x.split('=').map((y) => y.trim()) as [string, string];
                add(`plot(${name}, ${q(title)}, color = ${PLOT[i % PLOT.length]}${pane ? '' : ', display = display.data_window'})`);
            });
    };
    lines(d.show, true);
    lines(d.osc, false);
    const far = defines.has('targetDistLong') || defines.has('targetDistShort');
    if (!swap || far) add('plot(posSize != 0 ? stopNow : na, "Stop-loss", color = #ef5350, style = plot.style_linebr)');
    if (swap || far) add('plot(posSize != 0 ? goalNow : na, "Target", color = #26a69a, style = plot.style_linebr)');
    return L.join('\n') + '\n';
}
