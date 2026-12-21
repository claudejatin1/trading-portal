// VelaChart addition (not upstream PineTS): source-to-source conversion of Pine Script v4 (and,
// best effort, v3) to v5, so older scripts run on the v5+ transpiler. It follows TradingView's
// v4 → v5 migration guide: namespaced built-ins, study() → indicator(), typed input functions,
// iff() → ?:, transp= → color.new(), strategy `long=` → `direction=`.
// SPDX-License-Identifier: AGPL-3.0-only

const NAMESPACED: Record<string, string> = {};
const add = (ns: string, names: string) => names.split(/\s+/).filter(Boolean).forEach((n) => (NAMESPACED[n] = `${ns}.${n}`));
add('ta', `alma atr barssince bb bbw cci change cmo cog correlation cross crossover crossunder cum dev dmi ema falling
    highest highestbars hma kc kcw linreg lowest lowestbars macd median mfi mode mom percentile_linear_interpolation
    percentile_nearest_rank percentrank pivothigh pivotlow range rising rma roc rsi sar sma stdev stoch supertrend
    swma tsi valuewhen variance vwap vwma wma wpr`);
add('math', 'abs acos asin atan avg ceil cos exp floor log log10 max min pow random round round_to_mintick sign sin sqrt sum tan todegrees toradians');
add('request', 'security financial quandl splits dividends earnings');
add('ticker', 'heikinashi renko linebreak kagi pointfigure');
NAMESPACED.tostring = 'str.tostring';
NAMESPACED.tonumber = 'str.tonumber';
NAMESPACED.tickerid = 'ticker.new';
NAMESPACED.study = 'indicator';

/** v4 built-in variables that became ta.* in v5 (only when not followed by "("). */
const VARIABLES: Record<string, string> = Object.fromEntries(
    'tr obv accdist iii nvi pvi pvt wad wvad ii vwap'.split(' ').map((n) => [n, `ta.${n}`]),
);

const INPUT_TYPES: Record<string, string> = {
    'input.integer': 'input.int',
    'input.float': 'input.float',
    'input.bool': 'input.bool',
    'input.string': 'input.string',
    'input.source': 'input.source',
    'input.resolution': 'input.timeframe',
    'input.symbol': 'input.symbol',
    'input.session': 'input.session',
    'input.time': 'input.time',
    'input.color': 'input.color',
    integer: 'input.int',
    float: 'input.float',
    bool: 'input.bool',
    string: 'input.string',
    source: 'input.source',
    resolution: 'input.timeframe',
    symbol: 'input.symbol',
    session: 'input.session',
};
const SOURCES = new Set(['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'hlcc4']);
/** Calls that took `transp=` in v4 → index of their positional color argument. */
const TRANSP_CALLS: Record<string, number> = { plot: 2, plotshape: 4, plotchar: 4, plotarrow: -1, plotcandle: 5, plotbar: 5, bgcolor: 0, barcolor: 0, fill: 2, hline: 2 };

/** true for every char inside a string literal or comment. */
function mask(src: string): Uint8Array {
    const m = new Uint8Array(src.length);
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (c === '/' && src[i + 1] === '/') {
            while (i < src.length && src[i] !== '\n') m[i++] = 1;
        } else if (c === '"' || c === "'") {
            m[i++] = 1;
            while (i < src.length && src[i] !== c && src[i] !== '\n') {
                if (src[i] === '\\') m[i++] = 1;
                m[i++] = 1;
            }
            if (i < src.length) m[i] = 1;
        }
    }
    return m;
}

const isWord = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);

/** Index just past the ")" matching the "(" at `open`, or -1. */
function closeParen(src: string, m: Uint8Array, open: number): number {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (m[i]) continue;
        const c = src[i];
        if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') {
            depth--;
            if (depth === 0) return i + 1;
        }
    }
    return -1;
}

interface Arg { name: string | null; value: string }

function splitArgs(inner: string): Arg[] {
    const m = mask(inner);
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < inner.length; i++) {
        if (m[i]) continue;
        const c = inner[i];
        if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') depth--;
        else if (c === ',' && depth === 0) {
            parts.push(inner.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(inner.slice(start));
    if (parts.length === 1 && !parts[0]!.trim()) return [];
    return parts.map((p) => {
        const named = /^\s*([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]*)$/.exec(p);
        return named ? { name: named[1]!, value: named[2]!.trim() } : { name: null, value: p.trim() };
    });
}

const joinArgs = (args: Arg[]) => args.map((a) => (a.name ? `${a.name}=${a.value}` : a.value)).join(', ');

/**
 * Rewrite every call whose name matches `names` (outside strings/comments). `fn` returns the
 * replacement for the whole call, or null to keep it. Calls are handled last-first so inner
 * calls are rewritten before the calls that contain them.
 */
function rewriteCalls(src: string, names: RegExp, fn: (name: string, args: Arg[]) => string | null): string {
    const m = mask(src);
    const starts: { at: number; name: string; open: number }[] = [];
    const re = new RegExp(`(?<![\\w.])(${names.source})\\s*\\(`, 'g');
    for (let x; (x = re.exec(src)); ) {
        if (!m[x.index]) starts.push({ at: x.index, name: x[1]!, open: x.index + x[0].length - 1 });
    }
    for (const s of starts.reverse()) {
        const cm = mask(src);
        const end = closeParen(src, cm, s.open);
        if (end < 0) continue;
        const out = fn(s.name, splitArgs(src.slice(s.open + 1, end - 1)));
        if (out != null) src = src.slice(0, s.at) + out + src.slice(end);
    }
    return src;
}

function inferInputFn(defval: string | undefined): string {
    const v = (defval ?? '').trim();
    if (/^(true|false)$/.test(v)) return 'input.bool';
    if (/^-?\d+$/.test(v)) return 'input.int';
    if (/^-?(\d+\.\d*|\.\d+|\d+(\.\d*)?e-?\d+)$/i.test(v)) return 'input.float';
    if (/^["']/.test(v)) return 'input.string';
    if (SOURCES.has(v)) return 'input.source';
    if (/^(color\.|#[0-9a-f]{6})/i.test(v)) return 'input.color';
    return 'input';
}

/** Names the script itself defines as functions or variables (never renamed). */
function userNames(src: string): Set<string> {
    const names = new Set<string>();
    const m = mask(src);
    const re = /^[ \t]*(?:var\s+|varip\s+)?(?:(?:float|int|bool|string|color)\s+)?([A-Za-z_]\w*)\s*(?:\([^)\n]*\)\s*=>|=(?!=)|:=)/gm;
    for (let x; (x = re.exec(src)); ) if (!m[x.index + x[0].indexOf(x[1]!)]) names.add(x[1]!);
    // tuple declarations: [a, b] = ...
    for (const t of src.matchAll(/^[ \t]*\[([^\]\n]+)\]\s*=/gm)) t[1]!.split(',').forEach((n) => names.add(n.trim()));
    return names;
}

export function convertV4ToV5(source: string): string {
    let src = source.replace(/^(\s*\/\/\s*@version\s*=\s*)\d+(\s*)$/m, '$15$2');
    const own = userNames(src);

    // input(...) → typed input functions
    src = rewriteCalls(src, /input/, (_, args) => {
        const typeArg = args.find((a) => a.name === 'type');
        const defval = args.find((a) => a.name === 'defval') ?? args.find((a) => !a.name);
        const fn = typeArg ? INPUT_TYPES[typeArg.value] ?? 'input' : inferInputFn(defval?.value);
        return `${fn}(${joinArgs(args.filter((a) => a !== typeArg))})`;
    });

    // iff(cond, a, b) → (cond ? a : b)
    if (!own.has('iff')) {
        src = rewriteCalls(src, /iff/, (_, args) => (args.length === 3 ? `(${args[0]!.value} ? ${args[1]!.value} : ${args[2]!.value})` : null));
    }

    // transp=N → color.new(color, N)
    src = rewriteCalls(src, new RegExp(Object.keys(TRANSP_CALLS).join('|')), (_, args) => {
        const t = args.find((a) => a.name === 'transp');
        if (!t) return null;
        const rest = args.filter((a) => a !== t);
        const pos = TRANSP_CALLS[_]!;
        const positional = pos >= 0 && rest.slice(0, pos + 1).every((a) => !a.name) ? rest[pos] : undefined;
        const colorArg = rest.find((a) => a.name === 'color') ?? positional;
        if (colorArg && !/^na$/.test(colorArg.value)) colorArg.value = `color.new(${colorArg.value}, ${t.value})`;
        return `${_}(${joinArgs(rest)})`;
    });

    // strategy.entry/order(id, long, ...) → direction
    src = rewriteCalls(src, /strategy\.(?:entry|order)/, (name, args) => {
        const named = args.find((a) => a.name === 'long');
        const positional = !named && args[1] && !args[1].name ? args[1] : null;
        const a = named ?? positional;
        if (!a) return null;
        const v = a.value.trim();
        const dir = v === 'true' || v === 'strategy.long' ? 'strategy.long' : v === 'false' || v === 'strategy.short' ? 'strategy.short' : `(${v}) ? strategy.long : strategy.short`;
        if (named) { named.name = 'direction'; named.value = dir; }
        else positional!.value = dir;
        return `${name}(${joinArgs(args)})`;
    });

    // study(resolution=...) → indicator(timeframe=...)
    src = rewriteCalls(src, /study/, (_, args) => {
        for (const a of args) if (a.name === 'resolution') a.name = 'timeframe';
        return `indicator(${joinArgs(args)})`;
    });

    // Namespaced built-in functions and variables.
    const m = mask(src);
    src = src.replace(/(?<![\w.])([A-Za-z_]\w*)(?![\w])(\s*\()?/g, (whole, name: string, paren: string | undefined, offset: number) => {
        if (m[offset] || own.has(name)) return whole;
        if (paren && NAMESPACED[name]) return NAMESPACED[name] + paren;
        // `name =` (keyword argument) is never a variable reference
        if (!paren && VARIABLES[name] && !/^\s*=(?!=)/.test(src.slice(offset + name.length))) return VARIABLES[name];
        return whole;
    });

    // input.resolution / input.integer etc. used as constants elsewhere
    src = src.replace(/(?<![\w.])input\.(integer|resolution)\b/g, (_, t) => (t === 'integer' ? 'input.int' : 'input.timeframe'));
    return src;
}
