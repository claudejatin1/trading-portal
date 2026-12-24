/** Tests every strategy on the chosen market, as written and the other way round, slowest timeframes first because their data is smallest. */
import { baseFor } from './data/delta';
import { STOPPED, STRATEGIES, canBuild, dataEpoch, deltaMarkets, ensure, money, originalConfig, saveResults, setupKey, state } from './store';
import { ask } from './engineClient';
import type { BothWays } from './worker';

export interface RunState {
    running: boolean;
    text: string;
    /** 0 to 1. */
    progress: number;
    done: number;
    error: string;
    /** Strategies that could not run, and why. */
    skipped: Map<string, string>;
}

export const run: RunState = { running: false, text: '', progress: 0, done: 0, error: '', skipped: new Map() };
let abort: AbortController | null = null;

/** A button is being pressed. Redrawing it at that moment would lose the press. */
let pressing = false;
let letGo = 0;
window.addEventListener(
    'pointerdown',
    () => {
        clearTimeout(letGo);
        letGo = 0;
        pressing = true;
    },
    true,
);
// The click itself comes just after the finger lifts.
const release = (): void => {
    letGo ||= window.setTimeout(() => {
        letGo = 0;
        pressing = false;
    }, 80);
};
window.addEventListener('pointerup', release, true);
window.addEventListener('pointercancel', release, true);
// A menu or a dialog can swallow the release: moving with nothing held down shows that it is over.
window.addEventListener('pointermove', (e) => void (pressing && !e.buttons && release()), true);

const listeners = new Set<() => void>();
/** Calls `fn` when the run moves on: at once the first time, then at most every `every` ms. */
export function onRun(fn: () => void, every = 250): () => void {
    let timer = 0;
    let again = false;
    const go = (): void => {
        if (timer) {
            again = true;
            return;
        }
        if (pressing) again = true;
        else fn();
        timer = window.setTimeout(() => {
            timer = 0;
            if (again) {
                again = false;
                go();
            }
        }, every);
    };
    listeners.add(go);
    return () => {
        listeners.delete(go);
        clearTimeout(timer);
    };
}
const tell = (): void => listeners.forEach((f) => f());

export function stopAll(): void {
    abort?.abort();
}

export async function runAll(): Promise<void> {
    if (run.running) return;
    abort = new AbortController();
    const { signal } = abort;
    Object.assign(run, { running: true, text: 'Starting', progress: 0, done: 0, error: '' });
    run.skipped.clear();
    tell();
    const started = dataEpoch();
    // The market's own fee comes with the market list, so that is read before the charges are.
    if (state.sel.kind === 'delta') await deltaMarkets().catch(() => {});
    const m = money();
    const setup = setupKey();
    // Group by the candles they are built from, so results start appearing after the first small download.
    const groups = [60, 5, 1].map((b) => STRATEGIES.filter((s) => baseFor(s.tf) === b).sort((x, y) => Number(!!x.pair) - Number(!!y.pair) || x.tf - y.tf));
    const total = STRATEGIES.length;
    try {
        for (const group of groups) {
            for (const s of group) {
                if (signal.aborted || dataEpoch() !== started) throw new Error(STOPPED);
                const no = canBuild(s.tf) ?? (s.pair && state.sel.kind === 'csv' && !state.pair ? 'Needs a second market: choose one under Data' : null);
                if (no) {
                    run.skipped.set(s.id, no);
                    run.done++;
                    continue;
                }
                try {
                    await ensure(
                        s.tf,
                        !!s.pair,
                        (text, p) => {
                            run.text = p.total ? `${text}, ${Math.round((p.done / p.total) * 100)}%` : text;
                            tell();
                        },
                        signal,
                    );
                } catch (e) {
                    // Only the three two-market strategies need the second market, so the rest carry on without it.
                    if (!s.pair || signal.aborted || dataEpoch() !== started) throw e;
                    run.skipped.set(s.id, `Second market: ${e instanceof Error ? e.message : String(e)}`);
                    run.done++;
                    continue;
                }
                run.text = `Testing ${run.done + 1} of ${total}: ${s.name}`;
                try {
                    await saveResults(s.id, await ask<BothWays>({ type: 'both', config: originalConfig(s.id), money: m }), started, setup);
                } catch (e) {
                    run.skipped.set(s.id, e instanceof Error ? e.message : String(e));
                }
                run.done++;
                run.progress = run.done / total;
                tell();
            }
        }
    } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        if (!signal.aborted && text !== STOPPED) run.error = text;
    } finally {
        run.running = false;
        run.text = '';
        abort = null;
        tell();
    }
}
