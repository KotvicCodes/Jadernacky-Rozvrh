// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { showNews, unseenUpdates, UPDATES, type Update } from '../src/news';
import { initialState, saveState } from '../src/storage';

// jsdom has no modal dialogs; a minimal stand-in with the same open/close events.
beforeAll(() => {
  const proto = HTMLDialogElement.prototype;
  proto.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close ??= function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const first: Update = { id: '1', changes: ['první'] };
const second: Update = { id: '2', changes: ['druhá', 'třetí'] };
const third: Update = { id: '3', changes: ['čtvrtá'] };

const popup = () => document.querySelector('dialog');
const shown = () => [...document.querySelectorAll('.news-list li')].map((li) => li.textContent);

describe('Co je nového', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows a returning user the newest update until it is closed', () => {
    saveState(initialState());
    showNews([second, first]);
    expect(shown()).toEqual(['druhá', 'třetí']);
    // Reloading without closing it is not seeing it.
    document.body.replaceChildren();
    showNews([second, first]);
    popup()!.querySelector('button')!.click();
    expect(popup()).toBeNull();
    showNews([second, first]);
    expect(popup()).toBeNull();
  });

  it('comes back with everything published since', () => {
    saveState(initialState());
    showNews([first]);
    popup()!.close();
    showNews([third, second, first]);
    expect(shown()).toEqual(['čtvrtá', 'druhá', 'třetí']);
  });

  it('spares a first visit, but not the next update', () => {
    showNews([first]);
    expect(popup()).toBeNull();
    saveState(initialState());
    showNews([first]);
    expect(popup()).toBeNull();
    showNews([second, first]);
    expect(shown()).toEqual(['druhá', 'třetí']);
  });

  it('stays hidden for as long as there is no saved timetable', () => {
    showNews([first]);
    showNews([second, first]);
    expect(popup()).toBeNull();
    saveState(initialState());
    showNews([second, first]);
    expect(popup()).toBeNull();
  });

  it('closed in a browser tab with an older version, does not bring newer news back', () => {
    saveState(initialState());
    showNews([first]);
    const older = popup()!;
    showNews([second, first]);
    [...document.querySelectorAll('dialog')].at(-1)!.close();
    older.close();
    showNews([second, first]);
    expect(popup()).toBeNull();
  });

  it('counts as seen when a browser tab with an older version was closed first', () => {
    saveState(initialState());
    showNews([first]);
    const older = popup()!;
    showNews([second, first]);
    older.close();
    popup()!.close();
    showNews([second, first]);
    expect(popup()).toBeNull();
  });

  it('shows only the newest update when the last seen one is not listed any more', () => {
    expect(unseenUpdates('0', [third, second])).toEqual([third]);
  });

  it('stays out of the way without updates or storage', () => {
    saveState(initialState());
    showNews([]);
    expect(popup()).toBeNull();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => showNews([first])).not.toThrow();
    expect(popup()).toBeNull();
  });

  it('lists each published update once, with something to say', () => {
    expect(new Set(UPDATES.map((u) => u.id)).size).toBe(UPDATES.length);
    for (const update of UPDATES) expect(update.changes.length).toBeGreaterThan(0);
  });
});
