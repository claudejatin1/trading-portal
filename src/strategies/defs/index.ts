/** The 100 strategies, numbered in a fixed order. IDs never change: saved results refer to them. */
import { SESSIONS } from '../core/markets';
import type { Draft, ParamInfo, StrategyDef } from '../core/types';
import { LEVELS } from './levels';
import { OSCILLATORS } from './oscillators';
import { PRICE } from './price';
import { SESSION } from './session';
import { TREND } from './trend';

/** The rules were finished on 23 December 2026. Results from the next day on are a true forward test. */
export const WRITTEN = Date.UTC(2026, 11, 24);

function describeParams(d: Draft): ParamInfo[] {
    return Object.entries(d.p).map(([key, s]) => {
        if (s[0] === 'tf') return { key, kind: 'tf', label: s[2], def: s[1] as number, min: 3, max: 1440, step: 1 };
        if (s[0] === 'clock') return { key, kind: 'clock', label: s[2], def: s[1] as number, min: 0, max: 1439, step: 5 };
        const [def, label, min, max, step] = s as [number, string, number, number, number?];
        const int = step === undefined || (Number.isInteger(step) && Number.isInteger(def) && Number.isInteger(min));
        return { key, kind: int ? 'int' : 'float', label, def, min, max, step: step ?? 1 };
    });
}

function finish(d: Draft, i: number): StrategyDef {
    const [start, end] = Array.isArray(d.ses) ? d.ses : [SESSIONS[d.ses].start, SESSIONS[d.ses].end];
    const hasLong = /^\s*long\s*=/m.test(d.code);
    const hasShort = /^\s*short\s*=/m.test(d.code);
    return {
        ...d,
        id: `STR${String(i + 1).padStart(3, '0')}`,
        params: describeParams(d),
        start,
        end,
        sides: hasLong && hasShort ? 'both' : hasLong ? 'long' : 'short',
    };
}

export const STRATEGIES: StrategyDef[] = [...TREND, ...OSCILLATORS, ...LEVELS, ...SESSION, ...PRICE].map(finish);
export const byId = new Map(STRATEGIES.map((s) => [s.id, s]));
export const CATEGORIES = [...new Set(STRATEGIES.map((s) => s.cat))].sort();
