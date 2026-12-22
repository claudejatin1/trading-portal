// trading-portal addition (not upstream PineTS): source-to-source conversion of Pine Script
// v1, v2 and v3 to v4; v4tov5.ts takes it from there. It follows TradingView's migration guides:
//   v1 → v2  nothing changes
//   v2 → v3  security() looks ahead by default; variables may refer to themselves and to
//            variables declared further down
//   v3 → v4  built-in constants and variables move into namespaces (red → color.red)
// SPDX-License-Identifier: AGPL-3.0-only

import { analyzeNames, findArg, joinArgs, mask, references, renameReferences, rewriteCalls, statements } from './legacySource';

const RENAMED: Record<string, string> = {
    n: 'bar_index',
    ticker: 'syminfo.ticker',
    tickerid: 'syminfo.tickerid',
    period: 'timeframe.period',
    interval: 'timeframe.multiplier',
};
const add = (prefix: string, names: string) => names.split(' ').forEach((n) => (RENAMED[n] = prefix + n));
add('color.', 'aqua black blue fuchsia gray green lime maroon navy olive orange purple red silver teal white yellow');
add('plot.style_', 'line stepline histogram cross area columns circles linebr areabr');
add('hline.style_', 'solid dotted dashed');
add('dayofweek.', 'sunday monday tuesday wednesday thursday friday saturday');
add('timeframe.', 'isintraday isdaily isweekly ismonthly isdwm isseconds isminutes');

/** Built-in variables a script may read before it declares its own variable of the same name. */
const BUILTINS = new Set([...Object.keys(RENAMED), ...'open high low close volume hl2 hlc3 ohlc4 tr vwap obv accdist time year month dayofmonth dayofweek hour minute second na'.split(' ')]);

/**
 * v1/v2 allow `x = nz(x[1]) + 1`, and using a variable above its declaration. Later versions
 * need the variable to exist first: `x = na, x := nz(x[1]) + 1`.
 */
function declareBeforeUse(src: string): string {
    const names = analyzeNames(src);
    const sts = statements(src);
    const refs = references(src).filter((r) => !r.call);
    const edits: { at: number; remove: number; text: string }[] = [];

    for (const [name, all] of names.variables) {
        all.forEach((v, index) => {
            const st = v.declaration;
            if (!st || /^var(?:ip)?\s/.test(src.slice(st.start, st.end))) return;
            const eq = src.indexOf('=', v.at);

            // Used above the declaration (top-level variables only).
            const isLocal = (at: number) => all.some((o) => o !== v && at >= o.from && at < o.to);
            if (index === 0 && st.indent === 0 && st.inlineEnd === null && !BUILTINS.has(name)) {
                const use = refs.find((r) => r.name === name && r.at < st.start && !isLocal(r.at));
                if (use) {
                    const top = sts.filter((s) => s.indent === 0 && s.start <= use.at).pop()!;
                    const line = src.lastIndexOf('\n', top.start) + 1;
                    edits.push({ at: line, remove: 0, text: `${name} = na\n` }, { at: eq, remove: 0, text: ':' });
                    return;
                }
            }

            // Used in its own value, which for `x = if ...` includes the indented block below.
            let end = st.end;
            for (let i = sts.findIndex((s) => s.start === st.start) + 1; i < sts.length && /^\w+\s*=\s*(?:if|for)\b/.test(src.slice(v.at, st.end)); i++) {
                const s = sts[i]!;
                if (s.indent <= st.indent && !/^else\b/.test(src.slice(s.start, s.end))) break;
                end = s.end;
            }
            if (refs.some((r) => r.name === name && r.at > eq && r.at < end && (r.history || !BUILTINS.has(name)))) {
                edits.push({ at: st.start, remove: 0, text: `${name} = na, ` }, { at: eq, remove: 0, text: ':' });
            }
        });
    }
    edits.sort((a, b) => b.at - a.at);
    for (const e of edits) src = src.slice(0, e.at) + e.text + src.slice(e.at + e.remove);
    return src;
}

export function convertToV4(source: string, version: number): string {
    let src = source;

    if (version < 3) {
        src = declareBeforeUse(src);
        src = rewriteCalls(src, /security/, (name, args) =>
            findArg(args, 'lookahead', 4) ? null : `${name}(${joinArgs([...args, { name: 'lookahead', value: 'barmerge.lookahead_on' }])})`,
        );
    }

    // study(title, shorttitle, overlay, precision, ...): v4 put `format` in front of `precision`.
    src = rewriteCalls(src, /study|strategy/, (name, args) => {
        const rest = args.filter((a) => a.name !== 'linktoseries');
        const precision = findArg(rest, 'precision', 3);
        if (precision && !precision.name) {
            precision.name = 'precision';
            const scale = rest[4];
            if (scale && !scale.name) scale.name = 'scale';
        }
        return `${name}(${joinArgs(rest)})`;
    });

    const names = analyzeNames(src);
    return renameReferences(src, (ref) => {
        if (ref.call) return ref.name === 'color' && !names.functions.has('color') ? 'color.new' : null;
        // v1/v2 may read the history of their own variable before its declaration ends.
        const own = names.isVariable(ref.name, ref.at) || (version < 3 && ref.history && names.variables.has(ref.name));
        return !own && Object.prototype.hasOwnProperty.call(RENAMED, ref.name) ? RENAMED[ref.name]! : null;
    });
}

/**
 * TradingView reads a script without a `//@version` line as Pine v1. PineTS also accepts its own
 * JavaScript syntax without one, so only a script with a study() or strategy() declaration and
 * no JavaScript is taken for Pine.
 */
export function isUnversionedPine(source: string): boolean {
    const m = mask(source);
    const code = Array.from(source, (_, i) => (m[i] ? ' ' : source[i])).join('');
    return /^\s*(?:study|strategy)\s*\(/m.test(code) && !/\b(?:const|let)\s|=>\s*\{|;\s*$|\$\./m.test(code);
}
