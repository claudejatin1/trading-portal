import type { LineSpec, Segment, TradeLinesSource } from './tradeLines';

/**
 * Paper-trading broker for the portal. Real Delta Exchange orders need a signed API key,
 * so orders here are simulated against live Delta prices: market orders fill at the
 * live price, limit/stop orders fill when the price crosses them, and TP/SL brackets
 * close positions. One net position per market, isolated margin, leverage per order.
 * State is kept in localStorage so it survives reloads.
 */

export type Side = 'buy' | 'sell';
export type OrderType = 'limit' | 'stop';

/** What the broker needs to know about a market. */
export interface Instrument {
    symbol: string;
    tickSize: number;
    contractValue: number;
    currency: string;
    maxLeverage: number;
    fee: number;
}

export interface Order {
    id: string;
    symbol: string;
    side: Side;
    type: OrderType;
    qty: number;
    price: number;
    leverage: number;
    tp: number | null;
    sl: number | null;
    createdAt: number;
}

export interface Position {
    symbol: string;
    side: Side;
    qty: number;
    entry: number;
    leverage: number;
    tp: number | null;
    sl: number | null;
    openedAt: number;
}

export interface Fill {
    time: number;
    symbol: string;
    side: Side;
    qty: number;
    price: number;
    fee: number;
    /** Realized P&L of the part that closed a position (0 when opening). */
    pnl: number;
    source: string;
    currency: string;
}

interface State {
    wallets: Record<string, number>;
    positions: Record<string, Position>;
    orders: Order[];
    fills: Fill[];
    nextId: number;
}

export type BrokerEvent = { type: string; message: string; tone?: 'good' | 'bad' | 'info' };

const STORAGE_KEY = 'trading-portal.paper-account.v1';
export const STARTING_WALLETS: Record<string, number> = { USD: 10_000, INR: 1_000_000 };
const MAX_FILLS = 500;

const COLORS = {
    long: '#26a69a',
    short: '#ef5350',
    buyOrder: '#2962ff',
    sellOrder: '#ff9800',
    tp: '#26a69a',
    sl: '#ef5350',
};

const dir = (side: Side) => (side === 'buy' ? 1 : -1);
const BRACKET_PCT = 0.01;

function decimalsOf(tick: number): number {
    if (!(tick > 0)) return 2;
    return Math.max(0, Math.min(10, Math.ceil(-Math.log10(tick) - 1e-9)));
}

export function formatPrice(price: number, tick: number): string {
    if (!Number.isFinite(price)) return '–';
    return price.toLocaleString('en-US', { minimumFractionDigits: decimalsOf(tick), maximumFractionDigits: decimalsOf(tick) });
}

export function formatMoney(n: number, currency = 'USD'): string {
    const sym = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : '';
    const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '−' : ''}${sym}${s}${sym ? '' : ` ${currency}`}`;
}

export function signedMoney(n: number, currency = 'USD'): string {
    return `${n >= 0 ? '+' : ''}${formatMoney(n, currency)}`;
}

export class PaperBroker implements TradeLinesSource {
    private s: State;
    /** Market whose lines are drawn on the chart. */
    activeSymbol = '';
    onEvent: (e: BrokerEvent) => void = () => {};
    onChange: () => void = () => {};

    constructor(
        private readonly instrument: (symbol: string) => Instrument | undefined,
        private readonly price: (symbol: string) => number | undefined,
    ) {
        this.s = this.loadState();
    }

    // ── reads ─────────────────────────────────────────────────────────────────────────

    get positions(): Position[] {
        return Object.values(this.s.positions);
    }

    get orders(): readonly Order[] {
        return this.s.orders;
    }

    get fills(): readonly Fill[] {
        return this.s.fills;
    }

    get wallets(): Readonly<Record<string, number>> {
        return this.s.wallets;
    }

    position(symbol: string): Position | undefined {
        return this.s.positions[symbol];
    }

    unrealized(p: Position): number {
        const last = this.price(p.symbol);
        const cv = this.instrument(p.symbol)?.contractValue ?? 1;
        return last == null ? 0 : (last - p.entry) * p.qty * cv * dir(p.side);
    }

    margin(p: Position): number {
        const cv = this.instrument(p.symbol)?.contractValue ?? 1;
        return (p.entry * p.qty * cv) / p.leverage;
    }

    /** Price at which the position's loss eats its margin (isolated, fees ignored). */
    liquidationPrice(p: Position): number | null {
        if (p.leverage <= 1 && p.side === 'buy') return null;
        return p.entry * (1 - dir(p.side) / p.leverage);
    }

    private orderMargin(o: Order): number {
        const cv = this.instrument(o.symbol)?.contractValue ?? 1;
        return (o.price * o.qty * cv) / o.leverage;
    }

    /** Wallet balance + unrealized P&L. */
    equity(currency: string): number {
        let eq = this.s.wallets[currency] ?? 0;
        for (const p of this.positions) if (this.currencyOf(p.symbol) === currency) eq += this.unrealized(p);
        return eq;
    }

    /** Equity minus margin held by positions and resting orders. */
    available(currency: string): number {
        let used = 0;
        for (const p of this.positions) if (this.currencyOf(p.symbol) === currency) used += this.margin(p);
        for (const o of this.s.orders) if (this.currencyOf(o.symbol) === currency) used += this.orderMargin(o);
        return this.equity(currency) - used;
    }

    currencyOf(symbol: string): string {
        return this.instrument(symbol)?.currency ?? 'USD';
    }

    fmt(price: number, symbol = this.activeSymbol): string {
        return formatPrice(price, this.instrument(symbol)?.tickSize ?? 0.01);
    }

    roundPrice(price: number, symbol = this.activeSymbol): number {
        const tick = this.instrument(symbol)?.tickSize ?? 0.01;
        return Number((Math.round(price / tick) * tick).toFixed(decimalsOf(tick)));
    }

    // ── actions ───────────────────────────────────────────────────────────────────────

    market(symbol: string, side: Side, qty: number, leverage: number, tp: number | null = null, sl: number | null = null): boolean {
        const last = this.price(symbol);
        if (last == null) return this.refuse(`No live price for ${symbol} yet`);
        if (!this.checkMargin(symbol, side, qty, last, leverage)) return false;
        this.fill(symbol, side, qty, last, leverage, tp, sl, 'Market');
        return true;
    }

    place(symbol: string, side: Side, type: OrderType, qty: number, price: number, leverage: number, tp: number | null = null, sl: number | null = null): boolean {
        if (!(price > 0)) return this.refuse('Enter a valid price');
        price = this.roundPrice(price, symbol);
        if (!this.checkMargin(symbol, side, qty, price, leverage)) return false;
        const o: Order = { id: `o${this.s.nextId++}`, symbol, side, type, qty, price, leverage, tp, sl, createdAt: Date.now() };
        this.s.orders.push(o);
        this.emit('order_placed', `${symbol} ${side.toUpperCase()} ${type.toUpperCase()} ${qty} @ ${this.fmt(price, symbol)}`, 'info');
        return true;
    }

    cancel(id: string): void {
        const o = this.s.orders.find((x) => x.id === id);
        if (!o) return;
        this.s.orders = this.s.orders.filter((x) => x !== o);
        this.emit('order_cancelled', `${o.symbol} ${o.id} cancelled`, 'info');
    }

    closePosition(symbol: string, why = 'Closed at market'): void {
        const p = this.s.positions[symbol];
        const last = this.price(symbol);
        if (!p || last == null) return;
        this.fill(symbol, p.side === 'buy' ? 'sell' : 'buy', p.qty, last, p.leverage, null, null, why);
    }

    setBracket(symbol: string, kind: 'tp' | 'sl', price: number | null): void {
        const p = this.s.positions[symbol];
        if (!p) return;
        p[kind] = price == null ? null : this.clampBracket(kind, p.side, p.entry, this.roundPrice(price, symbol), symbol);
        this.emit(`${kind}_set`, `${symbol} ${kind.toUpperCase()} ${p[kind] == null ? 'removed' : `set @ ${this.fmt(p[kind]!, symbol)}`}`, 'info');
    }

    reset(): void {
        this.s = freshState();
        this.emit('reset', 'Paper account reset', 'info');
    }

    // ── price feed ────────────────────────────────────────────────────────────────────

    /** Match resting orders, brackets and liquidations of `symbol` against a new price. */
    onPrice(symbol: string, price: number): void {
        let touched = false;
        for (const o of this.s.orders) {
            if (o.symbol !== symbol) continue;
            const hit =
                o.type === 'limit' ? (o.side === 'buy' ? price <= o.price : price >= o.price) : o.side === 'buy' ? price >= o.price : price <= o.price;
            if (!hit) continue;
            this.s.orders = this.s.orders.filter((x) => x !== o);
            // Stops fill at the market (the trigger price, at worst the live price); limits at their price.
            const at = o.type === 'limit' ? o.price : price;
            this.fill(symbol, o.side, o.qty, at, o.leverage, o.tp, o.sl, `${o.type === 'limit' ? 'Limit' : 'Stop'} ${o.id}`);
            touched = true;
        }
        const p = this.s.positions[symbol];
        if (p) {
            const d = dir(p.side);
            const liq = this.liquidationPrice(p);
            if (liq != null && (price - liq) * d <= 0) {
                this.fill(symbol, p.side === 'buy' ? 'sell' : 'buy', p.qty, liq, p.leverage, null, null, 'Liquidated');
                touched = true;
            } else if (p.tp != null && (price - p.tp) * d >= 0) {
                this.fill(symbol, p.side === 'buy' ? 'sell' : 'buy', p.qty, p.tp, p.leverage, null, null, 'Take profit');
                touched = true;
            } else if (p.sl != null && (price - p.sl) * d <= 0) {
                this.fill(symbol, p.side === 'buy' ? 'sell' : 'buy', p.qty, price, p.leverage, null, null, 'Stop loss');
                touched = true;
            }
        }
        if (!touched && (p || symbol === this.activeSymbol)) this.onChange();
    }

    // ── internals ─────────────────────────────────────────────────────────────────────

    private checkMargin(symbol: string, side: Side, qty: number, price: number, leverage: number): boolean {
        const inst = this.instrument(symbol);
        if (!inst) return this.refuse(`Unknown market ${symbol}`);
        if (!(qty > 0)) return this.refuse('Enter a quantity above 0');
        if (leverage < 1 || leverage > inst.maxLeverage) return this.refuse(`Leverage must be 1–${inst.maxLeverage}x on ${symbol}`);
        // Orders that only reduce the position need no new margin.
        const p = this.s.positions[symbol];
        const opening = p && p.side !== side ? Math.max(0, qty - p.qty) : qty;
        const need = (price * opening * inst.contractValue) / leverage + price * qty * inst.contractValue * inst.fee;
        const avail = this.available(inst.currency);
        if (need > avail + 1e-9) return this.refuse(`Not enough margin: needs ${formatMoney(need, inst.currency)}, available ${formatMoney(avail, inst.currency)}`);
        return true;
    }

    private fill(symbol: string, side: Side, qty: number, price: number, leverage: number, tp: number | null, sl: number | null, source: string): void {
        const inst = this.instrument(symbol);
        const cv = inst?.contractValue ?? 1;
        const cur = inst?.currency ?? 'USD';
        const fee = price * qty * cv * (inst?.fee ?? 0);
        let pnl = 0;
        const p = this.s.positions[symbol];
        const label = (s: Side) => (s === 'buy' ? 'LONG' : 'SHORT');
        if (!p) {
            this.s.positions[symbol] = { symbol, side, qty, entry: price, leverage, tp, sl, openedAt: Date.now() };
            this.emit('position_opened', `${source}: ${symbol} ${label(side)} ${qty} @ ${this.fmt(price, symbol)}`, 'info');
        } else if (p.side === side) {
            p.entry = (p.entry * p.qty + price * qty) / (p.qty + qty);
            p.qty += qty;
            if (tp != null) p.tp = tp;
            if (sl != null) p.sl = sl;
            this.emit('position_increased', `${source}: ${symbol} now ${p.qty} @ ${this.fmt(p.entry, symbol)}`, 'info');
        } else {
            const closed = Math.min(p.qty, qty);
            pnl = (price - p.entry) * closed * cv * dir(p.side);
            if (qty < p.qty) {
                p.qty -= qty;
                this.emit('position_reduced', `${source}: ${symbol} reduced to ${p.qty} (${signedMoney(pnl, cur)})`, pnl >= 0 ? 'good' : 'bad');
            } else if (qty === p.qty) {
                delete this.s.positions[symbol];
                this.emit('position_closed', `${source}: ${symbol} closed @ ${this.fmt(price, symbol)} (${signedMoney(pnl, cur)})`, pnl >= 0 ? 'good' : 'bad');
            } else {
                this.s.positions[symbol] = { symbol, side, qty: qty - p.qty, entry: price, leverage, tp, sl, openedAt: Date.now() };
                this.emit('position_flipped', `${source}: ${symbol} flipped to ${label(side)} ${qty - p.qty} (${signedMoney(pnl, cur)})`, pnl >= 0 ? 'good' : 'bad');
            }
        }
        this.s.wallets[cur] = (this.s.wallets[cur] ?? 0) + pnl - fee;
        this.s.fills.unshift({ time: Date.now(), symbol, side, qty, price, fee, pnl, source, currency: cur });
        if (this.s.fills.length > MAX_FILLS) this.s.fills.length = MAX_FILLS;
        this.changed();
    }

    private refuse(message: string): false {
        this.onEvent({ type: 'rejected', message, tone: 'bad' });
        return false;
    }

    private emit(type: string, message: string, tone?: BrokerEvent['tone']): void {
        this.onEvent({ type, message, tone });
        this.changed();
    }

    private changed(): void {
        this.save();
        this.onChange();
    }

    private loadState(): State {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const s = JSON.parse(raw) as State;
                if (s && s.wallets && s.positions && Array.isArray(s.orders)) return { ...freshState(), ...s };
            }
        } catch {
            /* fall through */
        }
        return freshState();
    }

    private save(): void {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.s));
        } catch {
            /* storage full or blocked: keep going in memory */
        }
    }

    // ── TradeLinesSource (active market only) ─────────────────────────────────────────

    /** Line ids: `pos`, `pos:tp`, `pos:sl`, `o3`, `o3:tp`, `o3:sl`. */
    private target(id: string): { parent: Position | Order; kind: 'main' | 'tp' | 'sl'; entry: number; side: Side } | null {
        const [base, kind] = id.split(':') as [string, 'tp' | 'sl' | undefined];
        const parent = base === 'pos' ? this.s.positions[this.activeSymbol] : this.s.orders.find((o) => o.id === base);
        if (!parent) return null;
        const entry = 'entry' in parent ? parent.entry : parent.price;
        return { parent, kind: kind ?? 'main', entry, side: parent.side };
    }

    lines(): LineSpec[] {
        const sym = this.activeSymbol;
        const cur = this.currencyOf(sym);
        const out: LineSpec[] = [];
        const p = this.s.positions[sym];
        if (p) {
            const color = p.side === 'buy' ? COLORS.long : COLORS.short;
            const pnl = this.unrealized(p);
            out.push({
                id: 'pos',
                price: p.entry,
                color,
                dashed: false,
                draggable: false,
                axisText: this.fmt(p.entry),
                segments: [
                    { text: `${p.side === 'buy' ? 'LONG' : 'SHORT'} ${p.leverage}x`, style: 'fill', part: 'body' },
                    { text: signedMoney(pnl, cur), style: 'outline', color: pnl >= 0 ? COLORS.long : COLORS.short, part: 'body' },
                    { text: String(p.qty), style: 'outline', part: 'body' },
                    ...this.bracketButtons(p),
                    { text: '×', style: 'outline', part: 'close' },
                ],
            });
            out.push(...this.bracketLines('pos', p, p.entry, p.qty, false));
            const liq = this.liquidationPrice(p);
            if (liq != null && liq > 0) {
                out.push({
                    id: 'pos:liq',
                    price: liq,
                    color: '#f7a600',
                    dashed: true,
                    draggable: false,
                    faded: true,
                    axisText: this.fmt(liq),
                    segments: [{ text: 'LIQ', style: 'outline', color: '#f7a600', part: 'body' }],
                });
            }
        }
        for (const o of this.s.orders) {
            if (o.symbol !== sym) continue;
            const color = o.side === 'buy' ? COLORS.buyOrder : COLORS.sellOrder;
            out.push({
                id: o.id,
                price: o.price,
                color,
                dashed: true,
                draggable: true,
                axisText: this.fmt(o.price),
                segments: [
                    { text: `${o.side.toUpperCase()} ${o.type.toUpperCase()}`, style: 'fill', part: 'body' },
                    { text: String(o.qty), style: 'outline', part: 'body' },
                    ...this.bracketButtons(o),
                    { text: '×', style: 'outline', part: 'close' },
                ],
            });
            out.push(...this.bracketLines(o.id, o, o.price, o.qty, true));
        }
        return out;
    }

    private bracketButtons(x: Position | Order): Segment[] {
        const s: Segment[] = [];
        if (x.tp == null) s.push({ text: 'TP', style: 'outline', color: COLORS.tp, part: 'tp' });
        if (x.sl == null) s.push({ text: 'SL', style: 'outline', color: COLORS.sl, part: 'sl' });
        return s;
    }

    private bracketLines(id: string, x: Position | Order, entry: number, qty: number, faded: boolean): LineSpec[] {
        const out: LineSpec[] = [];
        const cv = this.instrument(this.activeSymbol)?.contractValue ?? 1;
        const cur = this.currencyOf(this.activeSymbol);
        for (const kind of ['tp', 'sl'] as const) {
            const price = x[kind];
            if (price == null) continue;
            const pnl = (price - entry) * qty * cv * dir(x.side);
            const pct = ((price - entry) / entry) * 100 * dir(x.side);
            out.push({
                id: `${id}:${kind}`,
                price,
                color: COLORS[kind],
                dashed: true,
                draggable: true,
                faded,
                axisText: this.fmt(price),
                segments: [
                    { text: kind.toUpperCase(), style: 'fill', part: 'body' },
                    { text: `${signedMoney(pnl, cur)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, style: 'outline', part: 'body' },
                    { text: String(qty), style: 'outline', part: 'body' },
                    { text: '×', style: 'outline', part: 'close' },
                ],
            });
        }
        return out;
    }

    /** Keep a TP on the profit side and an SL on the loss side of the entry. */
    private clampBracket(kind: 'tp' | 'sl', side: Side, entry: number, price: number, symbol = this.activeSymbol): number {
        const tick = this.instrument(symbol)?.tickSize ?? 0.01;
        const d = dir(side) * (kind === 'tp' ? 1 : -1);
        const min = entry + d * tick;
        return (price - min) * d < 0 ? this.roundPrice(min, symbol) : price;
    }

    move(id: string, price: number, final: boolean): void {
        const t = this.target(id);
        if (!t) return;
        const tick = this.instrument(this.activeSymbol)?.tickSize ?? 0.01;
        price = Math.max(tick, price);
        let from: number;
        if (t.kind === 'main') {
            if ('entry' in t.parent) return; // the position itself does not move
            const o = t.parent;
            from = o.price;
            const delta = price - o.price;
            o.price = price;
            if (o.tp != null) o.tp = this.roundPrice(o.tp + delta);
            if (o.sl != null) o.sl = this.roundPrice(o.sl + delta);
        } else {
            price = this.clampBracket(t.kind, t.side, t.entry, price);
            from = t.parent[t.kind]!;
            t.parent[t.kind] = price;
        }
        if (final) this.emit(`${t.kind === 'main' ? 'order' : t.kind}_moved`, `${this.activeSymbol} ${id} moved to ${this.fmt(price)}`, 'info');
        else if (from !== price) this.onChange();
    }

    defaultBracketPrice(parentId: string, kind: 'tp' | 'sl'): number | null {
        const t = this.target(parentId);
        if (!t) return null;
        const d = dir(t.side) * (kind === 'tp' ? 1 : -1);
        return this.roundPrice(t.entry * (1 + d * BRACKET_PCT));
    }

    createBracket(parentId: string, kind: 'tp' | 'sl', price: number): string | null {
        const t = this.target(parentId);
        if (!t || t.kind !== 'main' || t.parent[kind] != null) return null;
        t.parent[kind] = this.clampBracket(kind, t.side, t.entry, price);
        this.emit(`${kind}_created`, `${this.activeSymbol} ${kind.toUpperCase()} added @ ${this.fmt(t.parent[kind]!)}`, 'info');
        return `${parentId}:${kind}`;
    }

    close(id: string): void {
        const t = this.target(id);
        if (!t) return;
        if (t.kind !== 'main') {
            t.parent[t.kind] = null;
            this.emit(`${t.kind}_removed`, `${this.activeSymbol} ${t.kind.toUpperCase()} removed`, 'info');
        } else if ('entry' in t.parent) {
            this.closePosition(this.activeSymbol);
        } else {
            this.cancel(t.parent.id);
        }
    }

    snapshot(): unknown {
        return structuredClone(this.s);
    }

    restore(snapshot: unknown): void {
        this.s = structuredClone(snapshot as State);
        this.emit('drag_cancelled', 'Drag cancelled', 'info');
    }
}

function freshState(): State {
    return { wallets: { ...STARTING_WALLETS }, positions: {}, orders: [], fills: [], nextId: 1 };
}
