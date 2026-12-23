/**
 * Exchanges: trading hours, charges and money conventions.
 *
 * Hours and charges were checked on 23 Dec 2026. Charges follow a discount broker's published
 * list (Zerodha) and Delta Exchange India's fee card; every number can be edited on the page.
 * NSE timings changed twice in 2026, so hours carry the date they apply from.
 */
import { DAY, tradingDay } from './bars';

export type ExchangeId = 'delta' | 'nse_eq' | 'nse_fut' | 'nse_cur' | 'mcx';

export interface Charges {
    /** Broker or exchange fee, % of order value. */
    feePct: number;
    /** Most the fee can be per order, in money. 0 = no limit. */
    feeCap: number;
    /** STT (shares, futures) or CTT (commodities), % of value on the sell side. */
    taxSellPct: number;
    /** Exchange transaction charge, % of value. */
    exchangePct: number;
    /** SEBI turnover fee, % of value. */
    sebiPct: number;
    /** Stamp duty, % of value on the buy side. */
    stampBuyPct: number;
    /** GST, % of (fee + exchange charge + SEBI fee). */
    gstPct: number;
    /** Expected slip on market and stop orders, % of price. */
    slippagePct: number;
    /** Gap between best buy and sell price, % of price. Half is paid on each market or stop order. */
    spreadPct: number;
}

interface Hours {
    /** First day these hours apply (UTC date). */
    from: string;
    /** Minutes after midnight IST. */
    open: number;
    close: number;
}

export interface Exchange {
    id: ExchangeId;
    name: string;
    short: string;
    currency: string;
    /** Trades round the clock, every day. */
    always: boolean;
    hours: Hours[];
    hoursText: string;
    charges: Charges;
    capital: number;
    /** Largest position as a multiple of capital to start with. Futures need margin, not the full value. */
    leverage: number;
    /** Smallest order size step when the instrument doesn't say. */
    qtyStep: number;
    /** Trading days a year, for yearly ratios. */
    daysPerYear: number;
    source: string;
}

const hm = (h: number, m = 0): number => h * 60 + m;
const SEBI = 0.0001; // ₹10 per crore
const ALWAYS: Hours[] = [{ from: '1970-01-01', open: 0, close: 1440 }];

export const EXCHANGES: Record<ExchangeId, Exchange> = {
    delta: {
        id: 'delta',
        name: 'Delta Exchange India (crypto)',
        short: 'Delta',
        currency: '$',
        always: true,
        hours: ALWAYS,
        hoursText: 'Open 24 hours, every day',
        charges: { feePct: 0.05, feeCap: 0, taxSellPct: 0, exchangePct: 0, sebiPct: 0, stampBuyPct: 0, gstPct: 18, slippagePct: 0.01, spreadPct: 0.01 },
        capital: 10_000,
        leverage: 1,
        qtyStep: 0.001,
        daysPerYear: 365,
        source: 'Live from Delta Exchange India',
    },
    nse_eq: {
        id: 'nse_eq',
        name: 'NSE shares (intraday)',
        short: 'NSE shares',
        currency: '₹',
        always: false,
        hours: [
            { from: '1970-01-01', open: hm(9, 15), close: hm(15, 30) },
            // F&O shares stopped at 15:15 while the closing auction ran 15:15 to 15:35.
            { from: '2026-08-03', open: hm(9, 15), close: hm(15, 15) },
            { from: '2026-12-07', open: hm(9, 15), close: hm(15, 30) },
        ],
        hoursText: '09:15 to 15:30 IST, Monday to Friday (closing auction 15:30 to 15:40 is not traded)',
        charges: { feePct: 0.03, feeCap: 20, taxSellPct: 0.025, exchangePct: 0.00307, sebiPct: SEBI, stampBuyPct: 0.003, gstPct: 18, slippagePct: 0.02, spreadPct: 0.02 },
        capital: 500_000,
        leverage: 1,
        qtyStep: 1,
        daysPerYear: 250,
        source: 'Your CSV file',
    },
    nse_fut: {
        id: 'nse_fut',
        name: 'NSE futures (index and stock)',
        short: 'NSE futures',
        currency: '₹',
        always: false,
        hours: [
            { from: '1970-01-01', open: hm(9, 15), close: hm(15, 30) },
            { from: '2026-08-03', open: hm(9, 15), close: hm(15, 40) },
            { from: '2026-12-07', open: hm(9, 15), close: hm(15, 45) },
        ],
        hoursText: '09:15 to 15:45 IST, Monday to Friday (15:30 for index contracts on expiry day)',
        charges: { feePct: 0.03, feeCap: 20, taxSellPct: 0.05, exchangePct: 0.00183, sebiPct: SEBI, stampBuyPct: 0.002, gstPct: 18, slippagePct: 0.01, spreadPct: 0.01 },
        capital: 1_000_000,
        leverage: 5,
        qtyStep: 1,
        daysPerYear: 250,
        source: 'Your CSV file',
    },
    nse_cur: {
        id: 'nse_cur',
        name: 'NSE currency futures',
        short: 'NSE currency',
        currency: '₹',
        always: false,
        hours: [{ from: '1970-01-01', open: hm(9), close: hm(17) }],
        hoursText: '09:00 to 17:00 IST, Monday to Friday',
        charges: { feePct: 0.03, feeCap: 20, taxSellPct: 0, exchangePct: 0.00035, sebiPct: SEBI, stampBuyPct: 0.0001, gstPct: 18, slippagePct: 0.005, spreadPct: 0.005 },
        capital: 500_000,
        leverage: 5,
        qtyStep: 1,
        daysPerYear: 250,
        source: 'Your CSV file',
    },
    mcx: {
        id: 'mcx',
        name: 'MCX commodity futures',
        short: 'MCX',
        currency: '₹',
        always: false,
        hours: [{ from: '1970-01-01', open: hm(9), close: hm(23, 30) }],
        hoursText: '09:00 to 23:30 IST, Monday to Friday (23:55 from November to March)',
        charges: { feePct: 0.03, feeCap: 20, taxSellPct: 0.01, exchangePct: 0.0021, sebiPct: SEBI, stampBuyPct: 0.002, gstPct: 18, slippagePct: 0.02, spreadPct: 0.02 },
        capital: 1_000_000,
        leverage: 5,
        qtyStep: 1,
        daysPerYear: 250,
        source: 'Your CSV file',
    },
};

const starts = new Map<Hours, number>();
/** An exchange's hours on the day of `ms`, or null when it never closes. */
export function hoursOn(ex: Exchange, ms: number): { open: number; close: number } | null {
    if (ex.always) return null;
    const d = tradingDay(ms) * DAY;
    let hit = ex.hours[0]!;
    for (const h of ex.hours) {
        let s = starts.get(h);
        if (s == null) starts.set(h, (s = Date.parse(h.from + 'T00:00:00Z')));
        if (d >= s) hit = h;
    }
    return hit;
}
/** Where candles line up: the opening bell, or the UTC clock for a 24/7 market. */
export const anchorMin = (ex: Exchange): number | null => (ex.always ? null : ex.hours[0]!.open);

// ── sessions ───────────────────────────────────────────────────────────────────────

export type SessionId = 'opening' | 'morning' | 'afternoon' | 'late' | 'extended' | 'early' | 'day' | 'full';

export const SESSIONS: Record<SessionId, { label: string; start: number; end: number }> = {
    opening: { label: 'Opening', start: hm(9), end: hm(10) },
    morning: { label: 'Morning', start: hm(10), end: hm(12) },
    afternoon: { label: 'Afternoon', start: hm(12), end: hm(14) },
    late: { label: 'Late afternoon', start: hm(14), end: hm(15, 30) },
    extended: { label: 'Extended', start: hm(15, 30), end: hm(21) },
    early: { label: 'Opening + morning', start: hm(9), end: hm(12) },
    day: { label: 'Day (to 15:30)', start: hm(9), end: hm(15, 30) },
    full: { label: 'Full (9 to 21)', start: hm(9), end: hm(21) },
};
/** The five blocks people filter by. */
export const BLOCKS: SessionId[] = ['opening', 'morning', 'afternoon', 'late', 'extended'];

export const clock = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const parseClock = (s: string): number | null => {
    const m = /^(\d{1,2}):?(\d{2})$/.exec(s.trim());
    if (!m) return null;
    const v = Number(m[1]) * 60 + Number(m[2]);
    return v <= 1440 && Number(m[2]) < 60 ? v : null;
};
export const sessionLabel = (start: number, end: number): string => {
    for (const s of Object.values(SESSIONS)) if (s.start === start && s.end === end) return s.label;
    return `${clock(start)} to ${clock(end)}`;
};

// ── timeframes ─────────────────────────────────────────────────────────────────────

export const TIMEFRAMES = [1, 3, 5, 10, 15, 30, 60, 120, 240];
export const HIGHER = [3, 5, 10, 15, 30, 60, 120, 240, 1440];
export const tfLabel = (tf: number): string => (tf >= 1440 ? (tf === 1440 ? '1 day' : '1 week') : tf >= 60 ? `${tf / 60}h` : `${tf}m`);
export const tfLong = (tf: number): string => (tf >= 1440 ? '1 day' : tf >= 60 ? `${tf / 60} hour${tf > 60 ? 's' : ''}` : `${tf} minute${tf > 1 ? 's' : ''}`);
/** "5-minute", "1-hour": for use before a noun. */
export const tfEach = (tf: number): string => (tf >= 1440 ? '1-day' : tf >= 60 ? `${tf / 60}-hour` : `${tf}-minute`);
/** The usual step up from each timeframe, used when a strategy is moved to another one. */
const STEP_UP: Record<number, number> = { 1: 5, 3: 15, 5: 15, 10: 30, 15: 60, 30: 240, 60: 240, 120: 1440, 240: 1440 };
export const stepUp = (tf: number): number => STEP_UP[tf] ?? 1440;

// ── charges ────────────────────────────────────────────────────────────────────────

export interface ChargeParts {
    fee: number;
    tax: number;
    exchange: number;
    sebi: number;
    stamp: number;
    gst: number;
    slippage: number;
}
export const noParts = (): ChargeParts => ({ fee: 0, tax: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, slippage: 0 });

/** Charges on one filled order of `value`; adds each part to `sum` and returns the total. */
export function chargeOrder(c: Charges, value: number, buy: boolean, sum: ChargeParts): number {
    let fee = (value * c.feePct) / 100;
    if (c.feeCap > 0 && fee > c.feeCap) fee = c.feeCap;
    const exchange = (value * c.exchangePct) / 100;
    const sebi = (value * c.sebiPct) / 100;
    const gst = ((fee + exchange + sebi) * c.gstPct) / 100;
    const tax = buy ? 0 : (value * c.taxSellPct) / 100;
    const stamp = buy ? (value * c.stampBuyPct) / 100 : 0;
    sum.fee += fee;
    sum.exchange += exchange;
    sum.sebi += sebi;
    sum.gst += gst;
    sum.tax += tax;
    sum.stamp += stamp;
    return fee + exchange + sebi + gst + tax + stamp;
}

/** Average charge per side as % of value, for exports that take a single commission number. */
export function flatPct(c: Charges, orderValue: number): number {
    const s = noParts();
    const both = chargeOrder(c, orderValue, true, s) + chargeOrder(c, orderValue, false, s);
    return orderValue > 0 ? (both / 2 / orderValue) * 100 : 0;
}
