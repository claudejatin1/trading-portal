/** Turns numbers into a plain verdict. The rules are fixed and shown on the page. */
import type { Backtest } from './run';
import type { Stats } from './metrics';

export type Status = 'high' | 'profitable' | 'under' | 'none';

export const STATUS: Record<Status, { label: string; short: string }> = {
    high: { label: 'High performer', short: 'High' },
    profitable: { label: 'Profitable', short: 'Profit' },
    under: { label: 'Underperforming', short: 'Under' },
    none: { label: 'Not backtested', short: 'None' },
};

export const LIMITS = {
    /** Fewer trades than this is not enough to judge. */
    trades: 30,
    outTrades: 10,
    maxDD: 25,
    high: { profitFactor: 1.3, sharpe: 1, maxDD: 15, windows: 4, tStat: 2 },
};

export interface Verdict {
    status: Status;
    why: string;
}

export function classify(b: Pick<Backtest, 'all' | 'inS' | 'outS' | 'windows'> | null): Verdict {
    if (!b) return { status: 'none', why: 'Not run yet' };
    const { all, inS, outS, windows } = b;
    if (all.trades < LIMITS.trades) return { status: 'none', why: `Only ${all.trades} trades: at least ${LIMITS.trades} are needed to judge` };
    if (outS.trades < LIMITS.outTrades) return { status: 'none', why: `Only ${outS.trades} trades on unseen data: at least ${LIMITS.outTrades} are needed` };
    if (outS.net <= 0) return { status: 'under', why: 'Lost money on unseen data' };
    if (all.net <= 0) return { status: 'under', why: 'Lost money over the whole test' };
    if (all.expectancyR <= 0 || outS.expectancyR <= 0) return { status: 'under', why: 'The average trade loses' };
    if (all.maxDDPct > LIMITS.maxDD) return { status: 'under', why: `Drawdown of ${all.maxDDPct.toFixed(0)}% is above the ${LIMITS.maxDD}% limit` };
    const h = LIMITS.high;
    const good = windows.filter((w: Stats) => w.net > 0).length;
    if (outS.profitFactor >= h.profitFactor && all.sharpe >= h.sharpe && all.maxDDPct <= h.maxDD && good >= h.windows && all.tStat >= h.tStat) {
        return { status: 'high', why: `Profit in ${good} of ${windows.length} periods, and strong for its risk` };
    }
    if (inS.net <= 0) return { status: 'profitable', why: 'Made money overall and on unseen data, but lost money in the earlier 70%, so the edge is not steady' };
    return { status: 'profitable', why: 'Made money on unseen data with an acceptable drawdown' };
}
