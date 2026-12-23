/** What a strategy is made of. */
import type { SessionId } from './markets';
import type { RegimeId } from './regime';

/** [default, label, min, max, step]. Whole-number defaults with no step are integers. */
export type NumParam = [def: number, label: string, min: number, max: number, step?: number];
/** A second, larger timeframe in minutes. */
export type TfParam = ['tf', number, string];
/** A clock time in India, minutes after midnight. */
export type ClockParam = ['clock', number, string];
export type ParamSpec = NumParam | TfParam | ClockParam;

export interface ParamInfo {
    key: string;
    kind: 'int' | 'float' | 'tf' | 'clock';
    label: string;
    def: number;
    min: number;
    max: number;
    step: number;
}

/**
 * Stop-loss: `atr` = x ATRs from entry. `level` = beyond the price the rules name in
 * stopLong / stopShort, plus x ATRs of room.
 */
export type StopRule = { type: 'atr' | 'level'; x: number; what?: string };
/**
 * Target: `rr` = x times the stop distance. `atr` = x ATRs. `level` = the price the rules name in
 * targetLong / targetShort (x = share of the way). `none` = the trade ends on an exit rule or trailing stop.
 */
export type TargetRule = { type: 'rr' | 'atr' | 'level' | 'none'; x?: number; what?: string };

export type Market = 'crypto' | 'index' | 'stocks' | 'commodity' | 'currency';

/** One strategy as written in defs/. */
export interface Draft {
    name: string;
    cat: string;
    tf: number;
    /** Entry window: a named session, or [start, end] in minutes after midnight IST. */
    ses: SessionId | [number, number];
    /** The concept in one line. */
    idea: string;
    about: string;
    /** Market conditions it is built for. */
    good: RegimeId[];
    on: Market[];
    p: Record<string, ParamSpec>;
    /** The rules. Defines `long` and/or `short`, and optionally exitLong/exitShort and the stop and target levels. */
    code: string;
    /** Entry conditions in words. {a|b} reads a for buys and b for sells; {fast} shows a setting. */
    rules: string[];
    /** The rule-based exit in words, when the code has one. */
    exit?: string;
    stop: StopRule;
    target: TargetRule;
    /** Trailing stop in ATRs, and the profit (in R) before it starts. */
    trail?: [x: number, start?: number];
    /** Close after this many candles. */
    limit?: number;
    /** Intraday trades are closed by this time (minutes after midnight IST). Default 21:00. */
    by?: number;
    /** What an opposite signal does to an open trade. Default: close it and trade the other way. */
    opp?: 'reverse' | 'exit' | 'ignore';
    atr?: number;
    /** What would prove the idea wrong. */
    wrong: string;
    /** Lines on the price chart: "name=Label; name=Label". */
    show: string;
    /** Lines in a pane below, and its guide levels. */
    osc?: string;
    marks?: number[];
    /** Compares two markets, so it needs candles for a second one. */
    pair?: boolean;
}

export interface StrategyDef extends Draft {
    id: string;
    params: ParamInfo[];
    start: number;
    end: number;
    /** 'both', or the only side it trades. */
    sides: 'both' | 'long' | 'short';
}
