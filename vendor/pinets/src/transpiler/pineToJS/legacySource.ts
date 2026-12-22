// trading-portal addition (not upstream PineTS): source-level helpers shared by the converters
// for old Pine Script versions (v1tov4.ts and v4tov5.ts).
// SPDX-License-Identifier: AGPL-3.0-only

/** Per char: 0 = code, 1 = string literal, 2 = comment. */
export function mask(src: string): Uint8Array {
    const m = new Uint8Array(src.length);
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (c === '/' && src[i + 1] === '/') {
            while (i < src.length && src[i] !== '\n') m[i++] = 2;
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

const stripComments = (s: string) => {
    const m = mask(s);
    let out = '';
    for (let i = 0; i < s.length; i++) if (m[i] !== 2) out += s[i];
    return out;
};

/** Index just past the ")" matching the "(" at `open`, or -1. */
export function closeParen(src: string, m: Uint8Array, open: number): number {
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

export interface Arg { name: string | null; value: string }

function splitArgs(inner: string): Arg[] {
    inner = stripComments(inner);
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

export const joinArgs = (args: Arg[]) => args.map((a) => (a.name ? `${a.name}=${a.value}` : a.value)).join(', ');

/** The argument called `name`, or the positional one at `index`. */
export function findArg(args: Arg[], name: string, index: number): Arg | undefined {
    return args.find((a) => a.name === name) ?? (index >= 0 && args.slice(0, index + 1).every((a) => !a.name) ? args[index] : undefined);
}

/**
 * Rewrite every call to a built-in whose name matches `names` (outside strings/comments, and
 * not a function the script defines). `fn` returns the replacement for the whole call, or null
 * to keep it. Calls are handled last-first so inner calls are rewritten before the calls that
 * contain them.
 */
export function rewriteCalls(src: string, names: RegExp, fn: (name: string, args: Arg[], at: number) => string | null): string {
    const m = mask(src);
    const own = analyzeNames(src).functions;
    const starts: { at: number; name: string; open: number }[] = [];
    const re = new RegExp(`(?<![\\w.])(${names.source})\\s*\\(`, 'g');
    for (let x; (x = re.exec(src)); ) {
        if (!m[x.index] && !own.has(x[1]!)) starts.push({ at: x.index, name: x[1]!, open: x.index + x[0].length - 1 });
    }
    for (const s of starts.reverse()) {
        const end = closeParen(src, mask(src), s.open);
        if (end < 0) continue;
        const out = fn(s.name, splitArgs(src.slice(s.open + 1, end - 1)), s.at);
        if (out != null) src = src.slice(0, s.at) + out + src.slice(end);
    }
    return src;
}

/** One statement: a logical line, or one comma-separated part of it. */
export interface Statement {
    start: number;
    end: number;
    /** Indentation in columns; parts of one line share it. */
    indent: number;
    /** For the parts of a one-line function body (`f(x) => a = x, a * 2`): the end of that line. */
    inlineEnd: number | null;
}

const FUNCTION_HEAD = /^([A-Za-z_]\w*)[ \t]*\(([^()]*)\)\s*=>/;

/** Split a script into statements, following Pine's line wrapping (an indent that is not a multiple of 4). */
export function statements(src: string): Statement[] {
    const m = mask(src);
    const lines: { start: number; end: number; indent: number }[] = [];
    let depth = 0;
    for (let pos = 0; pos < src.length; ) {
        let end = src.indexOf('\n', pos);
        if (end < 0) end = src.length;
        const continued = depth > 0;
        let first = pos;
        let indent = 0;
        for (; first < end && /\s/.test(src[first]!); first++) indent += src[first] === '\t' ? 4 : 1;
        let last = first;
        for (let i = first; i < end; i++) {
            if (m[i] === 2) break;
            if (!/\s/.test(src[i]!)) last = i + 1;
            if (m[i]) continue;
            if (src[i] === '(' || src[i] === '[') depth++;
            else if (src[i] === ')' || src[i] === ']') depth--;
        }
        if (last > first) {
            const prev = lines[lines.length - 1];
            const open = prev && /(?:[-+*/%<>=?:,]|\b(?:and|or|not))$/.test(src.slice(prev.start, prev.end)) && !/=>$/.test(src.slice(prev.start, prev.end));
            if (prev && (continued || indent % 4 !== 0 || (open && indent > 0))) prev.end = last;
            else lines.push({ start: first, end: last, indent });
        }
        pos = end + 1;
    }

    const out: Statement[] = [];
    for (const line of lines) {
        const head = FUNCTION_HEAD.exec(src.slice(line.start, line.end));
        const bodyAt = head ? line.start + head[0].length : line.start;
        const inline = head !== null && bodyAt < line.end;
        if (head) out.push({ start: line.start, end: bodyAt, indent: line.indent, inlineEnd: null });
        if (head && !inline) continue;
        let start = bodyAt;
        let d = 0;
        const push = (end: number) => {
            let s = start;
            while (s < end && (m[s] === 2 || /\s/.test(src[s]!))) s++;
            if (s < end) out.push({ start: s, end, indent: line.indent, inlineEnd: inline ? line.end : null });
        };
        for (let i = bodyAt; i < line.end; i++) {
            if (m[i]) continue;
            if (src[i] === '(' || src[i] === '[') d++;
            else if (src[i] === ')' || src[i] === ']') d--;
            else if (src[i] === ',' && d === 0) {
                push(i);
                start = i + 1;
            }
        }
        push(line.end);
    }
    return out;
}

export interface Variable {
    name: string;
    /** Offset of the name in its declaration. */
    at: number;
    /** Where the name starts and stops meaning this variable. */
    from: number;
    to: number;
    /** The declaring statement, for plain `name = value` declarations. */
    declaration: Statement | null;
}

export interface Names {
    functions: Set<string>;
    variables: Map<string, Variable[]>;
    /** Whether `name` at `offset` is a variable, parameter or loop counter of the script. */
    isVariable(name: string, offset: number): boolean;
}

const DECLARATION = /^(?:(?:var|varip)\s+)?(?:(?:float|int|bool|string|color|line|label|box|table)(?:\[\])?\s+)?([A-Za-z_]\w*)\s*=(?!=)/;

/** The functions and variables a script defines, with the part of the source each variable is visible in. */
export function analyzeNames(src: string): Names {
    const functions = new Set<string>();
    const variables = new Map<string, Variable[]>();
    const sts = statements(src);
    const scopeEnd = (i: number, ends: (indent: number) => boolean) => {
        for (let j = i + 1; j < sts.length; j++) if (ends(sts[j]!.indent) && src.lastIndexOf('\n', sts[j]!.start) >= sts[i]!.end - 1) return sts[j]!.start;
        return src.length;
    };
    const declare = (name: string, at: number, from: number, to: number, declaration: Statement | null = null) => {
        if (!variables.has(name)) variables.set(name, []);
        variables.get(name)!.push({ name, at, from, to, declaration });
    };
    sts.forEach((st, i) => {
        const text = src.slice(st.start, st.end);
        const fn = FUNCTION_HEAD.exec(text);
        if (fn) {
            functions.add(fn[1]!);
            const to = scopeEnd(i, (indent) => indent <= st.indent);
            const open = st.start + text.indexOf('(');
            for (const p of fn[2]!.matchAll(/([A-Za-z_]\w*)\s*(?=,|$|=)/g)) declare(p[1]!, open + 1 + p.index!, open, to);
            return;
        }
        const loop = /^(?:[A-Za-z_]\w*\s*:?=\s*)?for\s+([A-Za-z_]\w*)\s*=/.exec(text);
        if (loop) declare(loop[1]!, st.start + /\bfor\s+/.exec(text)!.index + /\bfor\s+/.exec(text)![0].length, st.start, scopeEnd(i, (indent) => indent <= st.indent));
        const to = st.inlineEnd ?? scopeEnd(i, (indent) => indent < st.indent);
        const tuple = /^\[([^\]]+)\]\s*=(?!=)/.exec(text);
        if (tuple) for (const p of tuple[1]!.matchAll(/[A-Za-z_]\w*/g)) declare(p[0], st.start + 1 + p.index!, st.end, to);
        const plain = DECLARATION.exec(text);
        if (plain) declare(plain[1]!, st.start + plain[0].lastIndexOf(plain[1]!), st.end, to, st);
    });
    return {
        functions,
        variables,
        isVariable: (name, offset) => variables.get(name)?.some((v) => v.at === offset || (offset >= v.from && offset < v.to)) ?? false,
    };
}

export interface Reference {
    name: string;
    at: number;
    /** Followed by "(". */
    call: boolean;
    /** Followed by "[". */
    history: boolean;
}

/** Every plain identifier in the code: not a `.member`, a `namespace.`, or the name of a keyword argument. */
export function references(src: string): Reference[] {
    const m = mask(src);
    const out: Reference[] = [];
    let depth = 0;
    let last = 0;
    for (const x of src.matchAll(/(?<![\w.#])[A-Za-z_]\w*/g)) {
        const at = x.index!;
        for (; last < at; last++) if (!m[last]) depth += '(['.includes(src[last]!) ? 1 : ')]'.includes(src[last]!) ? -1 : 0;
        if (m[at]) continue;
        const rest = src.slice(at + x[0].length, at + x[0].length + 80);
        if (/^\s*\./.test(rest) || (depth > 0 && /^\s*=(?!=)/.test(rest))) continue;
        out.push({ name: x[0], at, call: /^\s*\(/.test(rest), history: /^\s*\[/.test(rest) });
    }
    return out;
}

/** Replace identifiers: `fn` returns the new text for one, or null to keep it. */
export function renameReferences(src: string, fn: (ref: Reference) => string | null): string {
    let out = '';
    let pos = 0;
    for (const ref of references(src)) {
        const to = fn(ref);
        if (to === null) continue;
        out += src.slice(pos, ref.at) + to;
        pos = ref.at + ref.name.length;
    }
    return out + src.slice(pos);
}
