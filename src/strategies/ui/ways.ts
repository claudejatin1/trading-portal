/**
 * The switch between a strategy as written and its anti strategy: the same signals, traded the other
 * way round. The dashboard, the market conditions and every strategy's own page use it.
 */
import { $$ } from './dom';

/** Address of a strategy's page. */
export const linkTo = (id: string, anti: boolean): string => `#/${id}${anti ? '/anti' : ''}`;
export const listLink = (anti: boolean): string => (anti ? '#/anti' : '#/');
export const conditionsLink = (anti: boolean): string => (anti ? '#/conditions/anti' : '#/conditions');

export interface Figure {
    text: string;
    /** 'up', 'down' or ''. */
    tone?: string;
}

export function waysSwitch(anti: boolean, original: Figure, against: Figure): string {
    const one = (way: string, on: boolean, name: string, about: string, f: Figure): string =>
        `<button type="button" data-way="${way}" aria-pressed="${on}"><b>${name}</b><em class="${f.tone ?? ''}">${f.text}</em><span>${about}</span></button>`;
    return `<div class="ways" role="group" aria-label="Which way to trade the signals">${one('original', !anti, 'Original', 'Follows every signal', original)}${one('anti', anti, 'Anti strategy', 'Does the opposite', against)}</div>`;
}

/** The menu keeps to the way that is on screen, so moving between pages doesn't switch it back. */
export function carryWay(anti: boolean): void {
    for (const a of $$<HTMLAnchorElement>('#nav a')) {
        if (a.dataset.nav === '') a.href = listLink(anti);
        if (a.dataset.nav === 'conditions') a.href = conditionsLink(anti);
    }
}
