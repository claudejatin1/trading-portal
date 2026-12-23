/**
 * The rule language. Each strategy's logic is a few lines of plain Pine-style text:
 *
 *     emaFast = ta.ema(close, fast)
 *     crossUp = ta.crossover(emaFast, emaSlow)
 *     long    = crossUp and close > vwap
 *
 * The same text is (1) run here over whole columns of candles for backtests and
 * (2) printed as Pine Script v6 for TradingView. One source, so the two can't drift apart.
 */
import { bucketStart, istDow, istMinute, resample, tradingDay, type Bars } from './bars';
import * as ta from './indicators';
import { LIB } from './library';

// ── syntax tree ────────────────────────────────────────────────────────────────────

export type Node =
    | { k: 'num'; v: number; s: string }
    | { k: 'str'; v: string }
    | { k: 'id'; name: string }
    | { k: 'un'; op: '-' | 'not'; a: Node }
    | { k: 'bin'; op: string; a: Node; b: Node }
    | { k: 'if'; c: Node; a: Node; b: Node }
    | { k: 'hist'; a: Node; n: Node }
    | { k: 'call'; name: string; args: Node[] };

export interface Stmt {
    /** Names assigned; empty for a comment or blank line. */
    names: string[];
    tuple: boolean;
    expr: Node | null;
    comment: string;
}

const TOKEN = /\s*(?:(\d+\.?\d*(?:e-?\d+)?|\.\d+)|([A-Za-z_][\w.]*)|"([^"]*)"|(==|!=|<=|>=|[-+*/%<>?:()[\],=]))/y;

interface Tok {
    t: 'num' | 'id' | 'str' | 'op' | 'end';
    v: string;
}

function tokenize(src: string): Tok[] {
    const out: Tok[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < src.length) {
        const at = TOKEN.lastIndex;
        const m = TOKEN.exec(src);
        if (!m) {
            if (!src.slice(at).trim()) break;
            throw new Error(`Can't read "${src.slice(at, at + 20)}" in: ${src}`);
        }
        if (m[1] != null) out.push({ t: 'num', v: m[1] });
        else if (m[2] != null) out.push({ t: 'id', v: m[2] });
        else if (m[3] != null) out.push({ t: 'str', v: m[3] });
        else out.push({ t: 'op', v: m[4]! });
    }
    out.push({ t: 'end', v: '' });
    return out;
}

/** Pine's own operator order. */
const PREC: Record<string, number> = { or: 2, and: 3, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 };

class Parser {
    private i = 0;
    constructor(
        private readonly toks: Tok[],
        private readonly src: string,
    ) {}
    private get tok(): Tok {
        return this.toks[this.i]!;
    }
    private fail(): never {
        throw new Error(`Unexpected "${this.tok.v || 'end of line'}" in: ${this.src}`);
    }
    private take(v: string): void {
        if (this.tok.v !== v || this.tok.t === 'str') this.fail();
        this.i++;
    }
    private is(v: string): boolean {
        return this.tok.v === v && this.tok.t !== 'str';
    }
    parseAll(): Node {
        const e = this.expr();
        if (this.tok.t !== 'end') this.fail();
        return e;
    }
    private expr(): Node {
        const c = this.binary(0);
        if (!this.is('?')) return c;
        this.i++;
        const a = this.expr();
        this.take(':');
        return { k: 'if', c, a, b: this.expr() };
    }
    private binary(min: number): Node {
        let a = this.unary();
        for (;;) {
            const op = this.tok.t === 'str' ? '' : this.tok.v;
            const p = PREC[op];
            if (p == null || p <= min) return a;
            this.i++;
            a = { k: 'bin', op, a, b: this.binary(p) };
        }
    }
    private unary(): Node {
        if (this.is('-')) {
            this.i++;
            return { k: 'un', op: '-', a: this.unary() };
        }
        if (this.is('not')) {
            this.i++;
            return { k: 'un', op: 'not', a: this.unary() };
        }
        return this.postfix(this.primary());
    }
    private postfix(a: Node): Node {
        while (this.is('[')) {
            this.i++;
            const n = this.expr();
            this.take(']');
            a = { k: 'hist', a, n };
        }
        return a;
    }
    private primary(): Node {
        const t = this.tok;
        this.i++;
        if (t.t === 'num') return { k: 'num', v: Number(t.v), s: t.v };
        if (t.t === 'str') return { k: 'str', v: t.v };
        if (t.t === 'id') {
            if (!this.is('(')) return { k: 'id', name: t.v };
            this.i++;
            const args: Node[] = [];
            while (!this.is(')')) {
                args.push(this.expr());
                if (!this.is(')')) this.take(',');
            }
            this.i++;
            return { k: 'call', name: t.v, args };
        }
        if (t.v === '(') {
            const e = this.expr();
            this.take(')');
            return e;
        }
        this.i--;
        return this.fail();
    }
}

export const parseExpr = (src: string): Node => new Parser(tokenize(src), src).parseAll();

const parsed = new Map<string, Stmt[]>();

/** Parse rule text, one statement per line. Results are remembered. */
export function parseProgram(src: string): Stmt[] {
    const hit = parsed.get(src);
    if (hit) return hit;
    const out: Stmt[] = [];
    for (const raw of src.split('\n')) {
        const cut = raw.indexOf('//');
        const comment = cut >= 0 ? raw.slice(cut + 2).trim() : '';
        const code = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
        if (!code) {
            if (comment) out.push({ names: [], tuple: false, expr: null, comment });
            continue;
        }
        const m = /^(\[[\w\s,]+\]|[A-Za-z_]\w*)\s*=(?!=)\s*(.+)$/.exec(code);
        if (!m) throw new Error(`Expected "name = rule" but found: ${code}`);
        const tuple = m[1]![0] === '[';
        const names = tuple
            ? m[1]!
                  .slice(1, -1)
                  .split(',')
                  .map((s) => s.trim())
            : [m[1]!];
        const expr = parseExpr(m[2]!);
        const hidden = hiddenCall(expr);
        if (hidden) throw new Error(`Put ${hidden} on a line of its own: ${code}`);
        out.push({ names, tuple, expr, comment });
    }
    parsed.set(src, out);
    return out;
}

/**
 * Pine v6 skips the right side of `and` / `or` and the unused branch of `?:`. A function that remembers
 * earlier candles would miss some there, and the exported script would trade differently from this page.
 */
function hiddenCall(e: Node): string | null {
    let found: string | null = null;
    walk(e, (n, parents) => {
        if (n.k !== 'call' || !isStateful(n.name)) return;
        const path = [...parents, n];
        for (let i = 0; i < parents.length; i++) {
            const p = parents[i]!;
            const child = path[i + 1]!;
            if ((p.k === 'bin' && (p.op === 'and' || p.op === 'or') && child === p.b) || (p.k === 'if' && child !== p.c)) found = n.name;
        }
    });
    return found;
}

/** Visit every node of an expression. */
export function walk(n: Node, fn: (n: Node, parents: Node[]) => void, parents: Node[] = []): void {
    fn(n, parents);
    const next = [...parents, n];
    if (n.k === 'un') walk(n.a, fn, next);
    else if (n.k === 'bin') {
        walk(n.a, fn, next);
        walk(n.b, fn, next);
    } else if (n.k === 'if') {
        walk(n.c, fn, next);
        walk(n.a, fn, next);
        walk(n.b, fn, next);
    } else if (n.k === 'hist') {
        walk(n.a, fn, next);
        walk(n.n, fn, next);
    } else if (n.k === 'call') for (const a of n.args) walk(a, fn, next);
}

// ── evaluation ─────────────────────────────────────────────────────────────────────

type Col = Float64Array;

/** A value: one number for the whole run (`s`), or a column with one number per candle (`c`). */
export interface Val {
    s: number;
    c: Col | null;
    /** True/false value (a missing one reads false, as in Pine v6). */
    bool: boolean;
    /** Identity of the calculation that produced it, for reuse between runs. */
    key: string;
}

/** Everything a rule can read: the candles, the clock, and optionally a second market. */
export class DataContext {
    readonly n: number;
    /** Finished calculations, reused across strategies and optimizer runs on the same candles. */
    private readonly memo = new Map<string, Val | Val[]>();
    private readonly htfCache = new Map<string, { ctx: DataContext; map: Int32Array }>();
    private pairCtx: { ctx: DataContext; map: Int32Array } | null = null;
    private readonly ids = new Map<string, number>();

    constructor(
        readonly bars: Bars,
        /** Exchange opening time (minutes after midnight IST) that candles line up with, or null for a 24/7 market. */
        readonly openMin: number | null,
        /** Candles of the second market, for pair strategies. */
        readonly pairBars: Bars | null = null,
        private readonly memoLimit = 90,
    ) {
        this.n = bars.n;
    }

    /** Keep long identities short. */
    short(key: string): string {
        if (key.length < 90) return key;
        let id = this.ids.get(key);
        if (id == null) this.ids.set(key, (id = this.ids.size + 1));
        return `#${id}`;
    }

    recall<T extends Val | Val[]>(key: string, make: () => T): T {
        const hit = this.memo.get(key);
        if (hit) {
            this.memo.delete(key);
            this.memo.set(key, hit);
            return hit as T;
        }
        const v = make();
        this.memo.set(key, v);
        if (this.memo.size > this.memoLimit) this.memo.delete(this.memo.keys().next().value!);
        return v;
    }

    /** Larger-timeframe candles, and for each candle here the last larger one that had fully closed. */
    higher(tf: number): { ctx: DataContext; map: Int32Array } {
        const key = String(tf);
        let h = this.htfCache.get(key);
        if (!h) {
            const hb = resample(this.bars, tf, this.openMin);
            const map = new Int32Array(this.n);
            let j = 0;
            for (let i = 0; i < this.n; i++) {
                const start = bucketStart(this.bars.time[i]!, tf, this.openMin);
                while (hb.time[j]! < start) j++;
                // The larger candle `j` is still forming, so only `j - 1` is known.
                map[i] = j - 1;
            }
            h = { ctx: new DataContext(hb, this.openMin, null, 30), map };
            this.htfCache.set(key, h);
        }
        return h;
    }

    /** The second market, matched candle by candle on open time (last known value if one is missing). */
    second(): { ctx: DataContext; map: Int32Array } {
        if (!this.pairBars) throw new Error('This strategy compares two markets, so it needs candles for a second one.');
        if (!this.pairCtx) {
            const p = this.pairBars;
            const map = new Int32Array(this.n);
            let j = -1;
            for (let i = 0; i < this.n; i++) {
                while (j + 1 < p.n && p.time[j + 1]! <= this.bars.time[i]!) j++;
                map[i] = j;
            }
            this.pairCtx = { ctx: new DataContext(p, this.openMin, null, 30), map };
        }
        return this.pairCtx;
    }
}

const scalar = (s: number, bool = false): Val => ({ s, c: null, bool, key: String(s) });

export interface EvalScope {
    params: Record<string, number>;
    /** When the market's day begins and ends, minutes after midnight IST (09:00 and 21:00 on a 24/7 market). */
    dayStart: number;
    dayEnd: number;
}

export class Evaluator {
    readonly vars = new Map<string, Val>();
    constructor(
        readonly ctx: DataContext,
        readonly scope: EvalScope,
        /** Inside another timeframe or market only settings and prices may be used. */
        private readonly nested = false,
    ) {}

    run(program: readonly Stmt[]): void {
        for (const st of program) {
            if (!st.expr) continue;
            if (st.tuple) {
                const e = st.expr;
                if (e.k !== 'call') throw new Error(`[${st.names.join(', ')}] needs a function that returns several values`);
                const vals = this.callMany(e);
                if (vals.length !== st.names.length) throw new Error(`${e.name} returns ${vals.length} values, not ${st.names.length}`);
                st.names.forEach((n, i) => this.vars.set(n, vals[i]!));
            } else this.vars.set(st.names[0]!, this.ev(st.expr));
        }
    }

    /** A named result as a full column, or null when the rules don't define it. */
    column(name: string): Col | null {
        const v = this.vars.get(name);
        return v ? this.col(v) : null;
    }

    private col(v: Val): Col {
        return v.c ?? new Float64Array(this.ctx.n).fill(v.s);
    }

    private num(n: Node, what: string): number {
        const v = this.ev(n);
        if (v.c) throw new Error(`${what} must be a fixed number`);
        return v.s;
    }

    private make(key: string, bool: boolean, fill: (out: Col) => void): Val {
        const c = new Float64Array(this.ctx.n);
        fill(c);
        return { s: NaN, c, bool, key: this.ctx.short(key) };
    }

    ev(n: Node): Val {
        switch (n.k) {
            case 'num':
                return scalar(n.v);
            case 'str':
                throw new Error(`"${n.v}" can't be used here`);
            case 'id':
                return this.id(n.name);
            case 'un': {
                const a = this.ev(n.a);
                const not = n.op === 'not';
                if (!a.c) return scalar(not ? (a.s ? 0 : 1) : -a.s, not);
                const x = a.c;
                return this.make(`${n.op}(${a.key})`, not, (o) => {
                    if (not) for (let i = 0; i < o.length; i++) o[i] = x[i] ? (x[i]! === x[i]! ? 0 : 1) : 1;
                    else for (let i = 0; i < o.length; i++) o[i] = -x[i]!;
                });
            }
            case 'bin':
                return this.bin(n.op, this.ev(n.a), this.ev(n.b));
            case 'if': {
                const c = this.ev(n.c);
                const a = this.ev(n.a);
                const b = this.ev(n.b);
                if (!c.c) return c.s && c.s === c.s ? a : b;
                const cc = c.c;
                return this.make(`if(${c.key},${a.key},${b.key})`, a.bool && b.bool, (o) => {
                    for (let i = 0; i < o.length; i++) o[i] = cc[i] && cc[i]! === cc[i]! ? (a.c ? a.c[i]! : a.s) : b.c ? b.c[i]! : b.s;
                });
            }
            case 'hist': {
                const a = this.ev(n.a);
                const back = this.num(n.n, 'A look-back in [ ]');
                if (!a.c || !back) return a;
                const x = a.c;
                return this.make(`${a.key}[${back}]`, a.bool, (o) => {
                    o.fill(a.bool ? 0 : NaN, 0, back);
                    if (back < o.length) o.set(x.subarray(0, o.length - back), back);
                });
            }
            case 'call': {
                const r = this.call(n);
                if (Array.isArray(r)) throw new Error(`${n.name} returns several values: write [a, b] = ${n.name}(…)`);
                return r;
            }
        }
    }

    private bin(op: string, a: Val, b: Val): Val {
        const bool = op in BOOL;
        const f = OPS[op]!;
        if (!a.c && !b.c) return scalar(f(a.s, b.s), bool);
        const n = this.ctx.n;
        const x = a.c;
        const y = b.c;
        const o = new Float64Array(n);
        // Written out per operator: this is the hottest loop in the optimizer.
        const xs = a.s;
        const ys = b.s;
        if (x && y) for (let i = 0; i < n; i++) o[i] = f(x[i]!, y[i]!);
        else if (x) for (let i = 0; i < n; i++) o[i] = f(x[i]!, ys);
        else for (let i = 0; i < n; i++) o[i] = f(xs, y![i]!);
        return { s: NaN, c: o, bool, key: this.ctx.short(`(${a.key}${op}${b.key})`) };
    }

    private id(name: string): Val {
        const v = this.vars.get(name);
        if (v) return v;
        const p = this.scope.params[name];
        if (p !== undefined) return scalar(p);
        if (name === 'dayStart') return scalar(this.scope.dayStart);
        if (name === 'dayEnd') return scalar(this.scope.dayEnd);
        if (name === 'tfMin') return scalar(this.ctx.bars.tf);
        if (name === 'na') return scalar(NaN);
        if (name === 'true') return scalar(1, true);
        if (name === 'false') return scalar(0, true);
        const src = SOURCES[name];
        if (src) return this.ctx.recall(name, () => ({ s: NaN, c: src(this.ctx.bars), bool: BOOL_SOURCES.has(name), key: name }));
        throw new Error(this.nested ? `"${name}" can't be used inside htf() or pair()` : `Unknown name "${name}"`);
    }

    private callMany(n: Extract<Node, { k: 'call' }>): Val[] {
        const r = this.call(n);
        return Array.isArray(r) ? r : [r];
    }

    private call(n: Extract<Node, { k: 'call' }>): Val | Val[] {
        const { name, args } = n;
        const ctx = this.ctx;

        // Another timeframe or market: evaluate there, then bring back only what was already known.
        if (name === 'htf' || name === 'pair') {
            const isHtf = name === 'htf';
            const body = args[isHtf ? 1 : 0]!;
            let src: { ctx: DataContext; map: Int32Array };
            let tag = 'pair';
            if (isHtf) {
                const t = args[0]!;
                const tf = t.k === 'str' ? (t.v === 'D' ? 1440 : t.v === 'W' ? 10080 : Number(t.v)) : this.num(t, 'A timeframe');
                src = ctx.higher(tf);
                tag = `htf${tf}`;
            } else src = ctx.second();
            const inner = new Evaluator(src.ctx, this.scope, true).ev(body);
            const key = `${tag}(${inner.key})`;
            return ctx.recall(ctx.short(key), () =>
                this.make(key, inner.bool, (o) => {
                    const map = src.map;
                    const miss = inner.bool ? 0 : NaN;
                    for (let i = 0; i < o.length; i++) o[i] = map[i]! < 0 ? miss : inner.c ? inner.c[map[i]!]! : inner.s;
                }),
            );
        }

        const vals = args.map((a) => this.ev(a));

        // Plain maths, candle by candle.
        const m = MATH[name];
        if (m) {
            const bool = name === 'na';
            if (vals.every((v) => !v.c)) return scalar(m(...vals.map((v) => v.s)), bool);
            return this.make(`${name}(${vals.map((v) => v.key).join(',')})`, bool, (o) => {
                if (vals.length === 1) {
                    const x = vals[0]!.c!;
                    for (let i = 0; i < o.length; i++) o[i] = m(x[i]!);
                } else if (vals.length === 2) {
                    const [a, b] = vals as [Val, Val];
                    for (let i = 0; i < o.length; i++) o[i] = m(a.c ? a.c[i]! : a.s, b.c ? b.c[i]! : b.s);
                } else for (let i = 0; i < o.length; i++) o[i] = m(...vals.map((v) => (v.c ? v.c[i]! : v.s)));
            });
        }

        const fn = FUNCS[name];
        const lib = LIB[name];
        if (!fn && !lib) throw new Error(`Unknown function ${name}()`);
        const key = `${name}(${vals.map((v) => v.key).join(',')})`;
        return ctx.recall(ctx.short(key), () => {
            const c = (i: number): Col => {
                if (!vals[i]) throw new Error(`${name}() needs more inputs`);
                return this.col(vals[i]!);
            };
            const s = (i: number): number => {
                const v = vals[i];
                if (!v || v.c) throw new Error(`${name}(): input ${i + 1} must be a fixed number`);
                return v.s;
            };
            const out = fn ? fn(ctx.bars, c, s) : lib!.run(ctx.bars, c, s);
            const bool = BOOL_FUNCS.has(name);
            const wrap = (col: Col, i: number): Val => ({ s: NaN, c: col, bool, key: ctx.short(`${key}.${i}`) });
            return Array.isArray(out) ? out.map(wrap) : wrap(out, 0);
        });
    }
}

/**
 * Numbers closer than this count as equal, as on TradingView. Without it, dust left by floating-point
 * sums (0.00000000000002) could turn a dead heat into a signal.
 */
const TIE = 1e-10;

const BOOL: Record<string, 1> = { and: 1, or: 1, '==': 1, '!=': 1, '<': 1, '>': 1, '<=': 1, '>=': 1 };
/** A missing value makes every comparison false, and counts as false in and/or. */
const OPS: Record<string, (a: number, b: number) => number> = {
    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '*': (a, b) => a * b,
    '/': (a, b) => (b === 0 ? NaN : a / b),
    '%': (a, b) => a % b,
    '<': (a, b) => (b - a >= TIE ? 1 : 0),
    '>': (a, b) => (a - b >= TIE ? 1 : 0),
    '<=': (a, b) => (a - b < TIE ? 1 : 0),
    '>=': (a, b) => (b - a < TIE ? 1 : 0),
    '==': (a, b) => (Math.abs(a - b) < TIE ? 1 : 0),
    '!=': (a, b) => (Math.abs(a - b) >= TIE ? 1 : 0),
    and: (a, b) => (a && b && a === a && b === b ? 1 : 0),
    or: (a, b) => ((a && a === a) || (b && b === b) ? 1 : 0),
};

const MATH: Record<string, (...a: number[]) => number> = {
    'math.abs': Math.abs,
    'math.max': Math.max,
    'math.min': Math.min,
    'math.sign': Math.sign,
    'math.sqrt': Math.sqrt,
    'math.log': Math.log,
    'math.log10': Math.log10,
    'math.pow': Math.pow,
    'math.floor': Math.floor,
    'math.round': Math.round,
    'math.avg': (...a) => a.reduce((x, y) => x + y, 0) / a.length,
    nz: (a, b = 0) => (a === a ? a : b),
    na: (a) => (a === a ? 0 : 1),
};

const map3 = (b: Bars, f: (i: number) => number): Col => {
    const o = new Float64Array(b.n);
    for (let i = 0; i < b.n; i++) o[i] = f(i);
    return o;
};

/** Prices and clock values a rule can name directly. */
const SOURCES: Record<string, (b: Bars) => Col> = {
    open: (b) => b.open,
    high: (b) => b.high,
    low: (b) => b.low,
    close: (b) => b.close,
    volume: (b) => b.volume,
    hl2: (b) => map3(b, (i) => (b.high[i]! + b.low[i]!) / 2),
    hlc3: (b) => map3(b, (i) => (b.high[i]! + b.low[i]! + b.close[i]!) / 3),
    ohlc4: (b) => map3(b, (i) => (b.open[i]! + b.high[i]! + b.low[i]! + b.close[i]!) / 4),
    bar_index: (b) => map3(b, (i) => i),
    /** Today's volume-weighted average price. */
    vwap: (b) => {
        const day = ta.newDay(b);
        if (b.n) day[0] = 1;
        return ta.vwap(SOURCES.hlc3!(b), b.volume, day, 0)[0];
    },
    /** Minutes after midnight IST when the candle opened. */
    tod: (b) => map3(b, (i) => istMinute(b.time[i]!)),
    dow: (b) => map3(b, (i) => istDow(b.time[i]!)),
    newDay: ta.newDay,
    newWeek: (b) => map3(b, (i) => (i && Math.floor((tradingDay(b.time[i]!) - 4) / 7) !== Math.floor((tradingDay(b.time[i - 1]!) - 4) / 7) ? 1 : 0)),
    'ta.obv': ta.obv,
};
const BOOL_SOURCES = new Set(['newDay', 'newWeek']);
const BOOL_FUNCS = new Set(['ta.crossover', 'ta.crossunder', 'ta.rising', 'ta.falling']);

type Fn = (b: Bars, col: (i: number) => Col, num: (i: number) => number) => Col | Col[];

const cross = (a: Col, b: Col, dir: 1 | -1): Col => {
    const o = new Float64Array(a.length);
    for (let i = 1; i < o.length; i++) o[i] = dir * (a[i]! - b[i]!) >= TIE && dir * (a[i - 1]! - b[i - 1]!) < TIE ? 1 : 0;
    return o;
};

const FUNCS: Record<string, Fn> = {
    'ta.sma': (_, c, n) => ta.sma(c(0), n(1)),
    'ta.ema': (_, c, n) => ta.ema(c(0), n(1)),
    'ta.rma': (_, c, n) => ta.rma(c(0), n(1)),
    'ta.wma': (_, c, n) => ta.wma(c(0), n(1)),
    'ta.hma': (_, c, n) => ta.hma(c(0), n(1)),
    'ta.vwma': (b, c, n) => ta.vwma(c(0), b.volume, n(1)),
    'ta.stdev': (_, c, n) => ta.stdev(c(0), n(1)),
    'ta.median': (_, c, n) => ta.median(c(0), n(1)),
    'ta.rsi': (_, c, n) => ta.rsi(c(0), n(1)),
    'ta.atr': (b, _, n) => ta.atr(b, n(0)),
    'ta.tr': (b) => ta.tr(b, true),
    'ta.macd': (_, c, n) => ta.macd(c(0), n(1), n(2), n(3)),
    'ta.bb': (_, c, n) => ta.bb(c(0), n(1), n(2)),
    'ta.kc': (b, c, n) => ta.kc(b, c(0), n(1), n(2)),
    'ta.supertrend': (b, _, n) => ta.supertrend(b, n(0), n(1)),
    'ta.dmi': (b, _, n) => ta.dmi(b, n(0), n(1)),
    'ta.sar': (b, _, n) => ta.sar(b, n(0), n(1), n(2)),
    'ta.stoch': (_, c, n) => ta.stoch(c(0), c(1), c(2), n(3)),
    'ta.wpr': (b, _, n) => ta.wpr(b, n(0)),
    'ta.cci': (_, c, n) => ta.cci(c(0), n(1)),
    'ta.cmo': (_, c, n) => ta.cmo(c(0), n(1)),
    'ta.mfi': (b, c, n) => ta.mfi(c(0), b.volume, n(1)),
    'ta.tsi': (_, c, n) => ta.tsi(c(0), n(1), n(2)),
    'ta.roc': (_, c, n) => ta.roc(c(0), n(1)),
    'ta.linreg': (_, c, n) => ta.linreg(c(0), n(1), n(2)),
    'ta.correlation': (_, c, n) => ta.correlation(c(0), c(1), n(2)),
    'ta.percentrank': (_, c, n) => ta.percentrank(c(0), n(1)),
    'ta.highest': (_, c, n) => ta.highest(c(0), n(1)),
    'ta.lowest': (_, c, n) => ta.lowest(c(0), n(1)),
    'ta.highestbars': (_, c, n) => ta.highestbars(c(0), n(1)),
    'ta.lowestbars': (_, c, n) => ta.lowestbars(c(0), n(1)),
    'ta.pivothigh': (_, c, n) => ta.pivot(c(0), n(1), n(2), 1),
    'ta.pivotlow': (_, c, n) => ta.pivot(c(0), n(1), n(2), -1),
    'ta.barssince': (_, c) => ta.barssince(c(0)),
    'ta.valuewhen': (_, c, n) => ta.valuewhen(c(0), c(1), n(2)),
    'ta.rising': (_, c, n) => ta.moving(c(0), n(1), 1),
    'ta.falling': (_, c, n) => ta.moving(c(0), n(1), -1),
    'ta.crossover': (_, c) => cross(c(0), c(1), 1),
    'ta.crossunder': (_, c) => cross(c(0), c(1), -1),
    'ta.vwap': (b, c, n) => ta.vwap(c(0), b.volume, c(1), n(2)),
    'math.sum': (_, c, n) => ta.sum(c(0), n(1)),
};

/** Functions that remember earlier candles. Pine v6 must call these on every candle. */
export const isStateful = (name: string): boolean => name in FUNCS || name in LIB || name === 'htf' || name === 'pair';
