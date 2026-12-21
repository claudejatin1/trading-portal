import { registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import type { Vela } from '@luxalgo/vela';

const STORAGE_KEY = 'velachart.pine-editor.source';

const EXAMPLE = `//@version=5
indicator("My EMA cross", overlay=true)
fastLen = input.int(9, "Fast length")
slowLen = input.int(21, "Slow length")
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast EMA", color.orange)
plot(slow, "Slow EMA", color.aqua)
plotshape(ta.crossover(fast, slow), "Bull cross", shape.triangleup, location.belowbar, color.green, size=size.small)
plotshape(ta.crossunder(fast, slow), "Bear cross", shape.triangledown, location.abovebar, color.red, size=size.small)
`;

const CSS = `
.pine-editor-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 1000; display: flex; align-items: center; justify-content: center; }
.pine-editor { width: min(760px, 94vw); height: min(560px, 86vh); display: flex; flex-direction: column; background: #16181d; color: #d1d4dc; border: 1px solid #2a2e39; border-radius: 10px; box-shadow: 0 12px 40px rgba(0,0,0,.5); font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
.pine-editor header { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid #2a2e39; font-weight: 600; font-size: 14px; }
.pine-editor header button { background: none; border: 0; color: #868993; font-size: 20px; cursor: pointer; line-height: 1; }
.pine-editor textarea { flex: 1; margin: 0; padding: 12px 16px; border: 0; resize: none; outline: none; background: #0f1115; color: #e0e3eb; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; tab-size: 4; }
.pine-editor footer { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-top: 1px solid #2a2e39; }
.pine-editor .status { flex: 1; color: #868993; white-space: pre-wrap; max-height: 4.2em; overflow: auto; }
.pine-editor .status.error { color: #f23645; }
.pine-editor .status.ok { color: #089981; }
.pine-editor footer button { padding: 6px 14px; border-radius: 6px; border: 1px solid #2a2e39; background: #2a2e39; color: #d1d4dc; cursor: pointer; font: inherit; }
.pine-editor footer button.primary { background: #2962ff; border-color: #2962ff; color: #fff; }
.pine-editor footer button:disabled { opacity: .5; cursor: default; }
`;

registerIcon(
    'pine-code',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"/></svg>',
);

/** Adds a "Pine Script" button to the topbar that opens an editor for custom scripts. */
export function installPineEditor(): void {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    registerWidgetAction({
        id: 'velachart.pine-editor',
        target: 'topbar',
        label: 'Pine Script',
        icon: 'pine-code',
        align: 'left',
        run: (ctx) => openEditor(ctx.chart),
    });
}

function openEditor(chart: Vela): void {
    if (document.querySelector('.pine-editor-backdrop')) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'pine-editor-backdrop';
    backdrop.innerHTML = `
        <div class="pine-editor" role="dialog" aria-label="Pine Script editor">
            <header><span>Pine Script editor</span><button type="button" aria-label="Close">×</button></header>
            <textarea spellcheck="false" wrap="off"></textarea>
            <footer>
                <div class="status">Write or paste a Pine Script (v4, v5 or v6) indicator, then add it to the chart.</div>
                <button type="button" data-act="example">Load example</button>
                <button type="button" class="primary" data-act="add">Add to chart</button>
            </footer>
        </div>`;
    document.body.appendChild(backdrop);

    const textarea = backdrop.querySelector('textarea')!;
    const status = backdrop.querySelector<HTMLDivElement>('.status')!;
    const addBtn = backdrop.querySelector<HTMLButtonElement>('[data-act="add"]')!;
    textarea.value = localStorage.getItem(STORAGE_KEY) ?? EXAMPLE;

    const setStatus = (text: string, kind: '' | 'ok' | 'error' = '') => {
        status.textContent = text;
        status.className = `status ${kind}`;
    };
    const close = () => {
        localStorage.setItem(STORAGE_KEY, textarea.value);
        backdrop.remove();
        document.removeEventListener('keydown', onKey, true);
    };
    const onKey = (e: KeyboardEvent) => {
        // Keep chart shortcuts (symbol search on letters, etc.) from firing while typing.
        e.stopPropagation();
        if (e.key === 'Escape') close();
        else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add();
        else if (e.key === 'Tab' && e.target === textarea) {
            e.preventDefault();
            textarea.setRangeText('    ', textarea.selectionStart, textarea.selectionEnd, 'end');
        }
    };

    const add = () => {
        const source = textarea.value.trim();
        if (!source) return setStatus('The script is empty.', 'error');
        localStorage.setItem(STORAGE_KEY, textarea.value);
        addBtn.disabled = true;
        setStatus('Compiling and running…');
        try {
            const handle = chart.addIndicator(source, { language: 'pine' });
            handle.on('ready', () => {
                addBtn.disabled = false;
                setStatus('Added to the chart. Remove it from its legend row.', 'ok');
            });
            handle.on('error', ({ error }: { error: unknown }) => {
                addBtn.disabled = false;
                setStatus(`Error: ${error instanceof Error ? error.message : String(error)}`, 'error');
                handle.remove();
            });
        } catch (err) {
            addBtn.disabled = false;
            setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`, 'error');
        }
    };

    backdrop.addEventListener('click', (e) => e.target === backdrop && close());
    backdrop.querySelector('header button')!.addEventListener('click', close);
    backdrop.querySelector('[data-act="example"]')!.addEventListener('click', () => {
        textarea.value = EXAMPLE;
        setStatus('Example loaded.');
    });
    addBtn.addEventListener('click', add);
    document.addEventListener('keydown', onKey, true);
    textarea.focus();
}
