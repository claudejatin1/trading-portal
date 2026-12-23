/** Small helpers for building the page: escaping, formatting, dialogs. */

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector<T>(sel)!;
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] => [...root.querySelectorAll<T>(sel)];

const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text that came from a file, a name box or an API goes through here before it reaches the page. */
export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ENT[c]!);

export function on<K extends keyof HTMLElementEventMap>(root: HTMLElement, type: K, sel: string, fn: (el: HTMLElement, e: HTMLElementEventMap[K]) => void): void {
    root.addEventListener(type, (e) => {
        const el = (e.target as Element | null)?.closest<HTMLElement>(sel);
        if (el && root.contains(el)) fn(el, e);
    });
}

// ── numbers ────────────────────────────────────────────────────────────────────────

const MINUS = '−';
const sign = (v: number): string => (v < 0 ? MINUS : '');
/** Indian grouping for rupees, thousands for dollars. */
export function money(v: number, cur: string, dec = Math.abs(v) >= 1000 ? 0 : 2): string {
    if (!Number.isFinite(v)) return '–';
    return `${sign(v)}${cur}${Math.abs(v).toLocaleString(cur === '₹' ? 'en-IN' : 'en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
}
export const signedMoney = (v: number, cur: string): string => (v > 0 ? '+' : '') + money(v, cur);
export function pct(v: number, dec = 1): string {
    if (!Number.isFinite(v)) return '–';
    const s = Math.abs(v).toFixed(dec);
    return `${v < 0 && Number(s) !== 0 ? MINUS : v > 0 && Number(s) !== 0 ? '+' : ''}${s}%`;
}
export const plainPct = (v: number, dec = 1): string => (Number.isFinite(v) ? `${v.toFixed(dec)}%` : '–');
export const fixed = (v: number, dec = 2): string => (v === Infinity ? 'No losses' : Number.isFinite(v) ? `${sign(v)}${Math.abs(v).toFixed(dec)}` : '–');
export const count = (v: number): string => v.toLocaleString('en-US');
export const tone = (v: number): string => (v > 0 ? 'up' : v < 0 ? 'down' : '');
export function price(v: number, tick: number): string {
    if (!Number.isFinite(v)) return '–';
    const dec = tick > 0 ? Math.max(0, Math.min(8, Math.ceil(-Math.log10(tick) - 1e-9))) : 2;
    return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

// ── dates, always in India time ────────────────────────────────────────────────────

const f = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o });
const DAY = f({ day: 'numeric', month: 'short', year: 'numeric' });
const STAMP = f({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const FULL = f({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const day = (ms: number): string => DAY.format(ms);
export const stamp = (ms: number): string => STAMP.format(ms).replace(',', '');
export const fullStamp = (ms: number): string => FULL.format(ms).replace(/,([^,]*)$/, '$1');
/** yyyy-mm-dd in India, for date boxes. */
export const isoDay = (ms: number): string => new Date(ms + 19_800_000).toISOString().slice(0, 10);
export function duration(ms: number): string {
    const m = Math.round(ms / 60_000);
    if (m < 60) return `${m} min`;
    const h = m / 60;
    if (h < 48) return `${h < 10 ? h.toFixed(1).replace('.0', '') : Math.round(h)} h`;
    return `${(h / 24).toFixed(1).replace('.0', '')} days`;
}

// ── messages and dialogs ───────────────────────────────────────────────────────────

let toastTimer = 0;
export function toast(text: string, bad = false): void {
    const el = $('#toast');
    el.textContent = text;
    el.className = `toast show${bad ? ' bad' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (el.className = 'toast'), bad ? 6000 : 3000);
}

/** A native dialog. Resolves with the value of the button pressed, or null when dismissed. */
export function dialog(title: string, body: string, setup?: (d: HTMLDialogElement, close: (v: string | null) => void) => void): Promise<string | null> {
    return new Promise((resolve) => {
        const d = document.createElement('dialog');
        d.className = 'dlg';
        d.innerHTML = `<form method="dialog"><header><h2>${esc(title)}</h2><button type="button" class="icon" data-close aria-label="Close">${icon('close')}</button></header><div class="dlg-body">${body}</div></form>`;
        document.body.append(d);
        let done = false;
        const close = (v: string | null): void => {
            if (done) return;
            done = true;
            d.close();
            d.remove();
            resolve(v);
        };
        d.addEventListener('cancel', () => close(null));
        d.addEventListener('close', () => close(d.returnValue || null));
        d.addEventListener('click', (e) => {
            if (e.target === d || (e.target as Element).closest('[data-close]')) close(null);
        });
        setup?.(d, close);
        d.showModal();
    });
}

export function download(name: string, text: string, type: string): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export async function copy(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const t = document.createElement('textarea');
        t.value = text;
        t.style.cssText = 'position:fixed;opacity:0';
        document.body.append(t);
        t.select();
        const ok = document.execCommand('copy');
        t.remove();
        return ok;
    }
}

const ICONS: Record<string, string> = {
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    back: '<path d="M10 3L5 8l5 5"/>',
    next: '<path d="M6 3l5 5-5 5"/>',
    down: '<path d="M4 6l4 4 4-4"/>',
    search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>',
    filter: '<path d="M2.5 4h11M4.5 8h7M6.5 12h3"/>',
    full: '<path d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3"/>',
};
export const icon = (name: string): string => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
