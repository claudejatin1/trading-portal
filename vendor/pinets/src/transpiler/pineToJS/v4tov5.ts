// VelaChart addition (not upstream PineTS): source-to-source conversion of Pine Script v4 to v5,
// so older scripts run on the v5+ transpiler (v1 to v3 go through v1tov4.ts first). It follows
// TradingView's v4 → v5 migration guide: namespaced built-ins, study() → indicator(), typed input
// functions, iff() → ?:, offset() → [], transp → color.new(), strategy `long=` → `direction=`.
// SPDX-License-Identifier: AGPL-3.0-only

import { type Arg, analyzeNames, closeParen, findArg, joinArgs, mask, renameReferences, rewriteCalls } from './legacySource';
import { convertToV4, isUnversionedPine } from './v1tov4';
import { extractPineScriptVersion } from './version';

const NAMESPACED: Record<string, string> = {};
const add = (ns: string, names: string) => names.split(/\s+/).filter(Boolean).forEach((n) => (NAMESPACED[n] = `${ns}.${n}`));
add('ta', `alma atr barssince bb bbw cci change cmo cog correlation cross crossover crossunder cum dev dmi ema falling
    highest highestbars hma kc kcw linreg lowest lowestbars macd median mfi mode mom percentile_linear_interpolation
    percentile_nearest_rank percentrank pivothigh pivotlow range rising rma roc rsi sar sma stdev stoch supertrend
    swma tr tsi valuewhen variance vwap vwma wma wpr`);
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
/**
 * Calls that took `transp` in v4 → positions of `transp` and of the color arguments it applies
 * to, and the transparency used when it was left out.
 */
const TRANSP_CALLS: Record<string, { transp: number; colors: [string, number][]; fallback?: string }> = {
    plot: { transp: 5, colors: [['color', 2]] },
    plotshape: { transp: 5, colors: [['color', 4]] },
    plotchar: { transp: 5, colors: [['color', 4]] },
    plotarrow: { transp: 4, colors: [['colorup', 2], ['colordown', 3]] },
    plotcandle: { transp: -1, colors: [['color', 5]] },
    plotbar: { transp: -1, colors: [['color', 5]] },
    bgcolor: { transp: 1, colors: [['color', 0]], fallback: '90' },
    barcolor: { transp: -1, colors: [['color', 0]] },
    fill: { transp: 3, colors: [['color', 2]], fallback: '90' },
    hline: { transp: -1, colors: [['color', 2]] },
};

/** v4's input() parameters, in order. */
const INPUT_PARAMS = ['defval', 'title', 'type', 'minval', 'maxval', 'confirm', 'step', 'options'];

/** Parameters that have another name in v5. */
const RENAMED_PARAMS: Record<string, Record<string, string>> = {
    study: { resolution: 'timeframe', resolution_gaps: 'timeframe_gaps' },
    security: { resolution: 'timeframe' },
    time: { resolution: 'timeframe' },
    time_close: { resolution: 'timeframe' },
    nz: { x: 'source', y: 'replacement' },
    rsi: { x: 'source', y: 'length' },
    swma: { x: 'source' },
    vwap: { x: 'source' },
    cross: { x: 'source1', y: 'source2' },
    crossover: { x: 'source1', y: 'source2' },
    crossunder: { x: 'source1', y: 'source2' },
    correlation: { source_a: 'source1', source_b: 'source2' },
    abs: { x: 'number' },
    round: { x: 'number' },
    sqrt: { x: 'number' },
    tostring: { x: 'value', y: 'format' },
    tonumber: { x: 'string' },
};

/**
 * Names v4 and older scripts could give their variables and functions that v5 reserves, or that
 * PineTS needs for its own bindings.
 */
const TAKEN = new Set(
    `catch class do ellipse in is polygon range return struct text throw try switch while type method enum import export
    varip var to by as int float bool string color line label box table array matrix map str math ta request ticker
    timeframe syminfo indicator strategy library input plot fill hline chart log runtime`.split(/\s+/),
);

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

/** `transp` applied to a color expression. `na` must stay `na`: color.new(na, 50) is half-transparent black. */
function withTransparency(color: string, transp: string): string {
    const m = mask(color);
    if (color[0] === '(' && closeParen(color, m, 0) === color.length) return `(${withTransparency(color.slice(1, -1).trim(), transp)})`;
    if (color === 'na') return color;
    if (/^(?:color\.\w+|#[0-9a-f]+)$/i.test(color)) return `color.new(${color}, ${transp})`;

    // cond ? a : b → apply it to each branch
    let depth = 0;
    let question = -1;
    let nested = 0;
    for (let i = 0; i < color.length; i++) {
        if (m[i]) continue;
        const c = color[i]!;
        if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') depth--;
        else if (depth > 0) continue;
        else if (c === '?') {
            if (question < 0) question = i;
            else nested++;
        } else if (c === ':' && question >= 0 && nested-- === 0) {
            const yes = withTransparency(color.slice(question + 1, i).trim(), transp);
            const no = withTransparency(color.slice(i + 1).trim(), transp);
            return `${color.slice(0, question).trim()} ? ${yes} : ${no}`;
        }
    }
    return `(na(${color}) ? na : color.new(${color}, ${transp}))`;
}

/** Rename the script's own variables and functions whose names v5 no longer allows. */
function freeTakenNames(src: string): string {
    const names = analyzeNames(src);
    const renamed = new Map<string, string>();
    for (const name of [...names.variables.keys(), ...names.functions]) {
        if (!TAKEN.has(name)) continue;
        let to = `${name}_`;
        while (new RegExp(`\\b${to}\\b`).test(src)) to += '_';
        renamed.set(name, to);
    }
    if (renamed.size === 0) return src;
    return renameReferences(src, ({ name, at, call }) => {
        const to = renamed.get(name);
        if (!to) return null;
        // `line x = ...` names the type, not the variable
        if (!call && /^[ \t]+(?!(?:and|or|to|by)\b)[A-Za-z_]/.test(src.slice(at + name.length))) return null;
        return (call ? names.functions.has(name) : names.isVariable(name, at)) ? to : null;
    });
}

/** Returns a function that replaces the script's variables in an expression by their values, a few levels deep. */
function valueExpander(src: string): (expr: string) => string {
    const { variables } = analyzeNames(src);
    const expand = (expr: string, depth: number): string =>
        depth === 0
            ? expr
            : renameReferences(expr, ({ name, call }) => {
                  const st = call ? undefined : variables.get(name)?.find((v) => v.declaration)?.declaration;
                  if (!st) return null;
                  const value = src.slice(st.start, st.end).replace(/^[^=]*=/, '');
                  return `(${/^\s*input\s*\(/.test(value) ? '0' : expand(value, depth - 1)})`;
              });
    return (expr) => expand(expr, 3);
}

export function convertV4ToV5(source: string): string {
    let src = source.replace(/^(\s*\/\/\s*@version\s*=\s*)\d+(\s*)$/im, '$15$2');
    src = freeTakenNames(src);
    const expand = valueExpander(src);

    // input(...) → typed input functions
    src = rewriteCalls(src, /input/, (_, args) => {
        args.forEach((a, i) => {
            if (!a.name && i >= 2 && INPUT_PARAMS[i]) a.name = INPUT_PARAMS[i]!;
        });
        const typeArg = args.find((a) => a.name === 'type');
        const limits = args.filter((a) => a.name === 'minval' || a.name === 'maxval' || a.name === 'step');
        let fn = (typeArg && INPUT_TYPES[typeArg.value]) || inferInputFn(findArg(args, 'defval', 0)?.value);
        // Without a type, `input(2, step=0.1)` and `input(someConst, minval=1)` take decimals.
        const decimals = fn === 'input' ? limits.length > 0 : fn === 'input.int' && limits.some((a) => /^-?\d*\.\d+$/.test(a.value));
        if (!typeArg && decimals) fn = 'input.float';
        return `${fn}(${joinArgs(args.filter((a) => a !== typeArg))})`;
    });

    src = rewriteCalls(src, new RegExp(Object.keys(RENAMED_PARAMS).join('|')), (name, args) => {
        const to = RENAMED_PARAMS[name]!;
        if (!args.some((a) => a.name && to[a.name])) return null;
        return `${name}(${joinArgs(args.map((a): Arg => ({ name: (a.name && to[a.name]) || a.name, value: a.value })))})`;
    });

    // rsi(up, down) with two series: the overload v5 dropped
    src = rewriteCalls(src, /rsi/, (_, args) => {
        const up = findArg(args, 'source', 0);
        const down = findArg(args, 'length', 1);
        if (!up || !down || !/\b(?:sum|[ersw]ma|vwma|swma|change|volume|close|open|high|low)\b/.test(expand(down.value))) return null;
        return `(100 - 100 / (1 + (${up.value}) / (${down.value})))`;
    });

    // iff(cond, a, b) → (cond ? a : b), offset(x, n) → (x)[n]
    src = rewriteCalls(src, /iff/, (_, args) => (args.length === 3 ? `(${args[0]!.value} ? ${args[1]!.value} : ${args[2]!.value})` : null));
    src = rewriteCalls(src, /offset/, (_, args) => (args.length === 2 ? `(${args[0]!.value})[${args[1]!.value}]` : null));

    // transp → color.new(color, transp)
    src = rewriteCalls(src, new RegExp(Object.keys(TRANSP_CALLS).join('|')), (name, args) => {
        const spec = TRANSP_CALLS[name]!;
        const given = findArg(args, 'transp', spec.transp);
        const colors = spec.colors.map(([n, i]) => findArg(args, n, i)).filter((a): a is Arg => a !== undefined);
        // The default does not apply to colors that carry their own transparency.
        const own = colors.some((c) => /color\.(?:new|rgb|from_gradient)\b|#[0-9a-f]{8}\b/i.test(expand(c.value)));
        const transp = given?.value ?? (own ? undefined : spec.fallback);
        if (transp === undefined) return null;
        if (transp !== '0') for (const c of colors) c.value = withTransparency(c.value, transp);
        return `${name}(${joinArgs(args.filter((a) => a !== given))})`;
    });

    // strategy.entry/order(id, long, ...) → direction
    src = rewriteCalls(src, /strategy\.(?:entry|order)/, (name, args) => {
        const a = findArg(args, 'long', 1);
        if (!a) return null;
        const v = a.value.trim();
        a.value = v === 'true' || v === 'strategy.long' ? 'strategy.long' : v === 'false' || v === 'strategy.short' ? 'strategy.short' : `(${v}) ? strategy.long : strategy.short`;
        if (a.name) a.name = 'direction';
        return `${name}(${joinArgs(args)})`;
    });

    // Namespaced built-in functions and variables. A variable may share its name with a
    // built-in function: rsi = rsi(close, 14).
    const names = analyzeNames(src);
    const has = (map: Record<string, string>, name: string) => Object.prototype.hasOwnProperty.call(map, name);
    src = renameReferences(src, ({ name, at, call }) => {
        if (call) return has(NAMESPACED, name) && !names.functions.has(name) ? NAMESPACED[name]! : null;
        return has(VARIABLES, name) && !names.isVariable(name, at) ? VARIABLES[name]! : null;
    });

    // input.resolution / input.integer etc. used as constants elsewhere
    src = src.replace(/(?<![\w.])input\.(integer|resolution)\b/g, (_, t) => (t === 'integer' ? 'input.int' : 'input.timeframe'));
    return src;
}

/** Bring a Pine script of any older version up to v5. v5+ scripts and PineTS syntax are returned unchanged. */
export function convertLegacyPine(source: string): string {
    const marker = extractPineScriptVersion(source);
    const version = marker ?? (isUnversionedPine(source) ? 1 : null);
    if (version === null || version >= 5) return source;
    let src = source.replace(/\r\n?/g, '\n');
    if (version < 4) src = convertToV4(src, version);
    // The marker goes last so that line numbers in error messages still match the script.
    if (marker === null) src = `${src.trimEnd()}\n//@version=4\n`;
    return convertV4ToV5(src);
}
