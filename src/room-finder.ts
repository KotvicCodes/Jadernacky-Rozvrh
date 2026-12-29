/**
 * UI of "Volné učebny": a teacher picks the weekday, start and length, and
 * sees which rooms are free for the whole time. It opens with the current
 * weekday and two-hour block. Nothing in the timetable changes.
 */
import { h } from './dom';
import { userMessage } from './errors';
import type { RoomCatalog } from './import/catalog';
import { countLabel, failedLabel, slotLabel, timeRange } from './labels';
import { field, openModal, slotFields } from './modal';
import type { Lesson } from './model';
import { FINDER_ROOMS, capacityLabel, currentSlot, findFreeRooms, groupByBuilding, ownClashes, roomDescription, type KnownRoom } from './rooms';
import './finder.css';
import './room-finder.css';

/** Where the last chosen building is remembered, in this browser only. */
const BUILDING_KEY = 'jaderka-rozvrh:rooms-building';
const ALL_BUILDINGS = '';

function rememberedBuilding(buildings: readonly string[]): string {
  try {
    const saved = localStorage.getItem(BUILDING_KEY) ?? ALL_BUILDINGS;
    return buildings.includes(saved) ? saved : ALL_BUILDINGS;
  } catch {
    return ALL_BUILDINGS;
  }
}

function rememberBuilding(building: string): void {
  try {
    if (building) localStorage.setItem(BUILDING_KEY, building);
    else localStorage.removeItem(BUILDING_KEY);
  } catch {
    // Private window or blocked storage: the choice just isn't remembered.
  }
}

/** Opens the dialog; resolves when it is closed. */
export function openRoomFinder(lessons: readonly Lesson[]): Promise<void> {
  return new Promise((resolve) => {
    const abort = new AbortController();
    let catalog: RoomCatalog | null = null;
    let loadError = '';
    let progress = '';
    /** Whether the teacher unfolded the busy rooms; kept while the time changes. */
    let busyOpen = false;

    // Most people teach in one building, so the list can be narrowed to it; the choice is remembered.
    const buildings = groupByBuilding(FINDER_ROOMS).map((group) => group.building);
    const initialBuilding = rememberedBuilding(buildings);
    const building = h(
      'select',
      { name: 'building' },
      h('option', { value: ALL_BUILDINGS, selected: initialBuilding === ALL_BUILDINGS }, 'Všechny budovy'),
      ...buildings.map((b) => h('option', { value: b, selected: b === initialBuilding }, b)),
    );
    const time = slotFields(currentSlot(new Date()), () => render());
    const clash = h('p', { class: 'rooms-clash', hidden: true });
    const results = h('div', { class: 'rooms-results' });
    // One short line for screen readers instead of re-reading the whole list on every change.
    const announce = h('p', { class: 'rooms-announce', role: 'status', 'aria-live': 'polite' });
    const closeBtn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Zavřít');

    const roomItem = (room: KnownRoom) => h(
      'li',
      { class: 'rooms-item', 'data-room': room.code },
      h('span', { class: 'rooms-code' }, room.code),
      h('span', { class: 'rooms-line' }, roomDescription(room)),
      room.capacity ? h('span', { class: 'rooms-line rooms-meta' }, capacityLabel(room.capacity)) : null,
    );

    const render = () => {
      const s = time.value();
      const mine = ownClashes(lessons, s);
      clash.hidden = !mine.length;
      clash.textContent = mine.length
        ? `V tomto čase máš v rozvrhu ${[...new Set(mine.map((l) => l.subject || 'jinou hodinu'))].join(', ')}`
        : '';

      if (!catalog) {
        const retry = loadError ? h('button', { type: 'button', class: 'btn' }, 'Zkusit znovu') : null;
        retry?.addEventListener('click', () => void load());
        const message = loadError || progress || 'Načítám rozvrhy…';
        results.replaceChildren(h('p', { class: `status${loadError ? ' finder-error' : ''}` }, message), retry ?? '');
        if (!progress || loadError) announce.textContent = message;
        return;
      }

      const rooms = building.value ? FINDER_ROOMS.filter((room) => room.building === building.value) : FINDER_ROOMS;
      const { free, busy } = findFreeRooms(s, catalog.timetables, catalog.rooms, rooms);
      const heading = h(
        'h3',
        { class: 'rooms-head' },
        free.length ? countLabel(free.length, 'volná učebna', 'volné učebny', 'volných učeben') : 'Žádná volná učebna',
        h('span', { class: 'rooms-when' }, slotLabel(s)),
      );
      const freeSection = free.length
        ? h(
          'div',
          { class: 'rooms-groups' },
          ...groupByBuilding(free).map((group) => h(
            'section',
            { class: 'rooms-group', 'aria-label': group.building },
            building.value ? null : h('h4', {}, group.building),
            h('ul', { class: 'rooms-list' }, ...group.rooms.map(roomItem)),
          )),
        )
        : h('p', { class: 'finder-empty rooms-empty' }, building.value
          ? `V tomto čase jsou všechny učebny v budově ${building.value} obsazené. Zkus jiný den, začátek, kratší délku nebo jinou budovu.`
          : 'V tomto čase jsou všechny učebny obsazené. Zkus jiný den, začátek nebo kratší délku.');

      let busySection: HTMLDetailsElement | null = null;
      if (busy.length) {
        const details = h(
          'details',
          { class: 'finder-clashes rooms-busy', open: busyOpen || !free.length },
          h('summary', {}, countLabel(busy.length, 'obsazená učebna', 'obsazené učebny', 'obsazených učeben')),
          h(
            'ul',
            { class: 'rooms-busy-list' },
            ...busy.map(({ room, uses }) => h(
              'li',
              { 'data-room': room.code },
              h('strong', {}, room.code),
              ' ',
              uses.map((u) => `${u.subject || 'hodina'} ${timeRange(u)}${u.sources.length ? ` (${u.sources.join(', ')})` : ''}`).join('; '),
            )),
          ),
        );
        details.addEventListener('toggle', () => { if (free.length) busyOpen = details.open; });
        busySection = details;
      }
      announce.textContent = `${heading.firstChild?.textContent ?? ''}, ${slotLabel(s)}`;
      results.replaceChildren(
        heading,
        freeSection,
        busySection ?? '',
        catalog.failed ? h('p', { class: 'finder-note' }, `${failedLabel(catalog.failed)}, některé obsazené učebny proto mohou vypadat volně.`) : '',
      );
    };

    const load = async () => {
      loadError = '';
      progress = '';
      render();
      try {
        const { loadRoomCatalog } = await import('./import/catalog');
        catalog = await loadRoomCatalog((done, total) => {
          progress = `Načítám rozvrhy… ${done}/${total}`;
          if (!catalog) render();
        }, abort.signal);
      } catch (err) {
        if (abort.signal.aborted) return;
        loadError = userMessage(err, 'Rozvrhy se nepodařilo načíst. Zkus stránku načíst znovu.');
      }
      render();
    };

    building.addEventListener('change', () => {
      rememberBuilding(building.value);
      render();
    });

    const form = h(
      'form',
      { method: 'dialog', class: 'lesson-form finder-form rooms-form' },
      h('h2', {}, 'Volné učebny'),
      field('Budova', building),
      time.element,
      clash,
      results,
      announce,
      h('div', { class: 'dialog-actions' }, h('span', { class: 'spacer' }), closeBtn),
    );
    form.addEventListener('submit', (event) => event.preventDefault());
    const dialog = openModal(form, {
      label: 'Volné učebny',
      className: 'finder-dialog rooms-dialog',
      onClose: () => {
        abort.abort();
        resolve();
      },
    });
    closeBtn.addEventListener('click', () => dialog.close());
    time.day.focus();
    void load();
  });
}
