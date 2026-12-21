import type { StrategyState, StrategyTrade } from '@luxalgo/vela';

export interface SideStats {
    trades: number;
    wins: number;
    winRate: number;
    netPnl: number;
}

export interface BacktestMetrics {
    initialCapital: number;
    finalEquity: number;
    netPnl: number;
    /** Net profit over initial capital, in percent. */
    roiPct: number;
    openPnl: number;
    closedTrades: number;
    openTrades: number;
    wins: number;
    losses: number;
    winRate: number;
    grossProfit: number;
    grossLoss: number;
    profitFactor: number;
    maxDrawdown: number;
    maxDrawdownPct?: number;
    avgTrade: number;
    avgTradePct: number;
    avgWin: number;
    avgLoss: number;
    winLossRatio: number;
    largestWin: number;
    largestLoss: number;
    maxConsecWins: number;
    maxConsecLosses: number;
    avgDurationMs: number;
    commission: number;
    long: SideStats;
    short: SideStats;
    sharpe?: number;
    sortino?: number;
    cagr?: number;
    buyHoldPct?: number;
    firstTime?: number;
    lastTime?: number;
}

export interface EquityPoint {
    time: number;
    equity: number;
}

/** P&L of a closed trade as a percent of the capital it put to work. */
export function tradePct(t: StrategyTrade): number {
    const notional = t.entry.price * t.qty;
    return notional > 0 && t.pnl != null ? (t.pnl / notional) * 100 : 0;
}

function sideStats(trades: StrategyTrade[]): SideStats {
    const wins = trades.filter((t) => (t.pnl ?? 0) > 0).length;
    return {
        trades: trades.length,
        wins,
        winRate: trades.length ? (wins / trades.length) * 100 : 0,
        netPnl: trades.reduce((s, t) => s + (t.pnl ?? 0), 0),
    };
}

export function computeMetrics(state: StrategyState | undefined, trades: readonly StrategyTrade[]): BacktestMetrics {
    const closed = trades.filter((t) => !t.open && t.exit);
    const open = trades.filter((t) => t.open);
    const pnls = closed.map((t) => t.pnl ?? 0);
    const winsArr = pnls.filter((p) => p > 0);
    const lossArr = pnls.filter((p) => p < 0);

    const initialCapital = state?.initialCapital ?? 0;
    const grossProfit = state?.grossProfit ?? winsArr.reduce((a, b) => a + b, 0);
    const grossLoss = Math.abs(state?.grossLoss ?? lossArr.reduce((a, b) => a + b, 0));
    const netPnl = state?.netPnl ?? pnls.reduce((a, b) => a + b, 0);
    const openPnl = state?.openPnl ?? 0;

    let maxConsecWins = 0;
    let maxConsecLosses = 0;
    let w = 0;
    let l = 0;
    for (const p of pnls) {
        if (p > 0) {
            w++;
            l = 0;
        } else if (p < 0) {
            l++;
            w = 0;
        } else {
            w = l = 0;
        }
        maxConsecWins = Math.max(maxConsecWins, w);
        maxConsecLosses = Math.max(maxConsecLosses, l);
    }

    const avgWin = winsArr.length ? winsArr.reduce((a, b) => a + b, 0) / winsArr.length : 0;
    const avgLoss = lossArr.length ? lossArr.reduce((a, b) => a + b, 0) / lossArr.length : 0;
    const durations = closed.map((t) => t.exit!.time - t.entry.time);
    const times = trades.flatMap((t) => (t.exit ? [t.entry.time, t.exit.time] : [t.entry.time]));

    return {
        initialCapital,
        finalEquity: state?.equity ?? initialCapital + netPnl + openPnl,
        netPnl,
        roiPct: initialCapital > 0 ? (netPnl / initialCapital) * 100 : 0,
        openPnl,
        closedTrades: closed.length,
        openTrades: open.length,
        wins: winsArr.length,
        losses: lossArr.length,
        winRate: closed.length ? (winsArr.length / closed.length) * 100 : 0,
        grossProfit,
        grossLoss,
        profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
        maxDrawdown: state?.maxDrawdown ?? 0,
        maxDrawdownPct: state?.maxDrawdownPct,
        avgTrade: closed.length ? netPnl / closed.length : 0,
        avgTradePct: closed.length ? closed.reduce((s, t) => s + tradePct(t), 0) / closed.length : 0,
        avgWin,
        avgLoss,
        winLossRatio: avgLoss !== 0 ? avgWin / Math.abs(avgLoss) : 0,
        largestWin: winsArr.length ? Math.max(...winsArr) : 0,
        largestLoss: lossArr.length ? Math.min(...lossArr) : 0,
        maxConsecWins,
        maxConsecLosses,
        avgDurationMs: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0,
        commission: trades.reduce((s, t) => s + (t.commission ?? 0), 0),
        long: sideStats(closed.filter((t) => t.side === 'long')),
        short: sideStats(closed.filter((t) => t.side === 'short')),
        sharpe: state?.sharpe,
        sortino: state?.sortino,
        cagr: state?.cagr,
        buyHoldPct: state?.buyHoldPct,
        firstTime: times.length ? Math.min(...times) : undefined,
        lastTime: times.length ? Math.max(...times) : undefined,
    };
}

/** Realized equity after each closed trade, starting from the initial capital. */
export function equityCurve(initialCapital: number, trades: readonly StrategyTrade[]): EquityPoint[] {
    const closed = trades.filter((t) => !t.open && t.exit).sort((a, b) => a.exit!.time - b.exit!.time);
    if (!closed.length) return [];
    const pts: EquityPoint[] = [{ time: closed[0]!.entry.time, equity: initialCapital }];
    let eq = initialCapital;
    for (const t of closed) {
        eq += t.pnl ?? 0;
        pts.push({ time: t.exit!.time, equity: eq });
    }
    return pts;
}
