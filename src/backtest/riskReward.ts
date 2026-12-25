/**
 * Fixed risk:reward mode for the backtester.
 *
 * Rewrites a Pine strategy so that every trade has the same shape:
 *   - it still enters on the script's own signals (`strategy.entry` / `strategy.order`),
 *     but only when flat, so a trade is never reversed or added to;
 *   - the stop-loss sits `stopX` ATRs from the entry price, the target `ratio` times that
 *     distance on the other side, both fixed when the trade opens;
 *   - the size is chosen so that hitting the stop loses `riskPct` % of current equity
 *     (capped at `maxLeverage` times equity);
 *   - the script's own exits (`strategy.close`, `close_all`, `exit`, `cancel`) are switched
 *     off, so a trade ends only at its stop or its target.
 */
import { convertLegacyPine } from 'pinets';

export interface RiskRewardOptions {
    /** Stop distance in ATRs. */
    stopX: number;
    atrLen: number;
    /** Target distance as a multiple of the stop distance (the R in 1:R). */
    ratio: number;
    /** % of equity lost when the stop is hit. */
    riskPct: number;
    maxLeverage: number;
}

/** Reward ratios tried by "Compare ratios". */
export const RR_SWEEP = [1, 1.5, 2, 3, 4, 5];

export const RR_DEFAULTS: RiskRewardOptions = { stopX: 8, atrLen: 14, ratio: 2, riskPct: 1, maxLeverage: 10 };

/** Declaration overrides that go with the rewritten script: margin for `maxLeverage`. */
export function riskRewardProps(o: RiskRewardOptions): Record<string, number> {
    const margin = 100 / Math.max(1, o.maxLeverage);
    return { margin_long: margin, margin_short: margin };
}

const num = (v: number) => (Number.isFinite(v) ? String(+v.toFixed(6)) : '0');

/** Index just past the `)` matching the `(` at `open`, skipping strings and comments. */
function matchParen(src: string, open: number): number {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        const c = src[i];
        if (c === '"' || c === "'") {
            for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
        } else if (c === '/' && src[i + 1] === '/') {
            while (i < src.length && src[i] !== '\n') i++;
        } else if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') {
            depth--;
            if (depth === 0) return i + 1;
        }
    }
    return -1;
}

/** Split a call's argument text at top-level commas. */
function splitArgs(text: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'") {
            for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
        } else if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') depth--;
        else if (c === ',' && depth === 0) {
            out.push(text.slice(start, i).trim());
            start = i + 1;
        }
    }
    const last = text.slice(start).trim();
    if (last) out.push(last);
    return out;
}

const NAMED = /^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]*)$/;

/** Rebuild a strategy.* call for fixed risk:reward mode. */
function rewriteCall(fn: string, args: string[]): string {
    const positional: string[] = [];
    const named = new Map<string, string>();
    for (const a of args) {
        const m = NAMED.exec(a);
        if (m) named.set(m[1]!, m[2]!);
        else positional.push(a);
    }
    if (fn === 'entry' || fn === 'order') {
        const id = named.get('id') ?? positional[0] ?? '"Entry"';
        const dir = named.get('direction') ?? positional[1] ?? 'strategy.long';
        const comment = named.get('comment');
        return `strategy.${fn}(${id}, ${dir}, qty=__rrQty${comment ? `, comment=${comment}` : ''}, when=strategy.position_size == 0)`;
    }
    // Exits and cancels: keep the call (so the script still compiles) but never let it act.
    named.delete('when');
    const rest = [...positional, ...[...named].map(([k, v]) => `${k}=${v}`), 'when=false'];
    return `strategy.${fn}(${rest.join(', ')})`;
}

/** The script rewritten for fixed risk:reward, as Pine v5+. Throws if it has no strategy() declaration. */
export function applyRiskReward(source: string, o: RiskRewardOptions): string {
    let src = convertLegacyPine(source);

    // Rewrite order calls from the end so earlier offsets stay valid.
    const calls = [...src.matchAll(/\bstrategy\.(entry|order|close_all|close|exit|cancel_all|cancel)\s*\(/g)];
    for (const m of calls.reverse()) {
        const lineStart = src.lastIndexOf('\n', m.index!) + 1;
        if (src.slice(lineStart, m.index).includes('//')) continue; // in a comment
        const open = m.index! + m[0].length - 1;
        const close = matchParen(src, open);
        if (close < 0) continue;
        const args = splitArgs(src.slice(open + 1, close - 1));
        src = src.slice(0, m.index) + rewriteCall(m[1]!, args) + src.slice(close);
    }

    // The prelude goes right after the strategy(...) declaration.
    const decl = /^strategy\s*\(/m.exec(src);
    if (!decl) throw new Error('No strategy(...) declaration found.');
    const declEnd = matchParen(src, decl.index + decl[0].length - 1);
    if (declEnd < 0) throw new Error('The strategy(...) declaration is not closed.');
    const lineEnd = src.indexOf('\n', declEnd);
    const at = lineEnd < 0 ? src.length : lineEnd + 1;

    const prelude = `
// ── Fixed risk:reward (added by the backtester) ──
__rrDist = math.max(ta.atr(${Math.max(1, Math.round(o.atrLen))}) * ${num(o.stopX)}, syminfo.mintick)
__rrQty = math.min(strategy.equity * ${num(o.riskPct)} / 100 / __rrDist, strategy.equity * ${num(o.maxLeverage * 0.98)} / close)
var float __rrRisk = na
`;
    const epilogue = `
// ── Fixed risk:reward exits (added by the backtester) ──
// The stop distance is the one measured on the signal candle; it stays fixed for the whole trade.
if strategy.position_size == 0
    __rrRisk := __rrDist
strategy.exit("R:R", loss=math.max(1, math.round(__rrRisk / syminfo.mintick)), profit=math.max(1, math.round(__rrRisk * ${num(o.ratio)} / syminfo.mintick)), comment_loss="Stop-loss", comment_profit="Target ${num(o.ratio)}R")
`;
    src = src.slice(0, at) + prelude + src.slice(at);
    return src.replace(/\s*$/, '\n') + epilogue;
}
