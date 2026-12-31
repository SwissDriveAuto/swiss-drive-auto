/**
 * The vehicle of each player while the screen is split: one button opens a small box in their own part, where they
 * choose the kind, the model and the colour (split-choice.ts), and see it at once. Their vehicle stands still
 * meanwhile, since the same keys drive and choose; the others drive on.
 */
import type { Action } from './bindings.ts';
import type { CameraView, Driving } from './drive.ts';
import type { Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { t } from './locale.ts';
import { personColour } from './people.ts';
import { playerLabel, type SplitChoices } from './split-choice.ts';
import { chooseKeys, Choosing, type ChoosePress } from './split-chooser.ts';
import { hide } from './page-writes.ts';
import type { Part } from './split-layout.ts';
import { choiceRows } from './split-rows.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

export interface SplitVehiclesHost {
  container: HTMLElement;
  game: Pick<GameState, 'seats' | 'races'>;
  choices: Pick<SplitChoices, 'rows' | 'step' | 'who'>;
  keyLayout(): ReadonlyMap<string, string> | undefined;
  signal: AbortSignal;
}

interface Box {
  seat: Seat;
  driving: Driving;
  place: number;
  root: HTMLElement;
  choosing: Choosing;
  /** What the box shows. */
  shown: string;
  /** The camera before: the vehicle is seen from outside meanwhile. */
  view: CameraView;
  /** The vehicle stands: one in the air lands first. */
  stands: boolean;
}

export type SplitVehicles = ReturnType<typeof makeSplitVehicles>;

export function makeSplitVehicles({ container, game, choices, keyLayout, signal }: SplitVehiclesHost) {
  const root = Object.assign(document.createElement('div'), { id: 'split-vehicles' });
  container.append(root);
  let boxes: Box[] = [];
  /** Something is over the game and takes the input. */
  let covered = false;

  const boxOf = (seat: Seat): Box | undefined => boxes.find((b) => b.seat === seat);

  function open(seat: Seat): void {
    const { driving } = seat;
    const place = game.seats.indexOf(seat);
    // (in a race the vehicle stays)
    if (!driving?.active || place < 0 || game.races?.racing) return;
    const el = Object.assign(document.createElement('div'), { className: 'panel split-vehicle' });
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', t('game.split.yourVehicle', { name: playerLabel(choices, place) }));
    el.style.setProperty('--person', personColour(place));
    root.append(el);
    boxes.push({ seat, driving, place, root: el, choosing: new Choosing(choices, place), shown: '', view: driving.view, stands: false });
    driving.view = 'chase';
    seat.desktop.yaw = seat.desktop.pitch = 0;
  }

  function close(box: Box): void {
    boxes = boxes.filter((b) => b !== box);
    box.root.remove();
    box.driving.view = box.view;
  }

  function press(box: Box, what: ChoosePress): void {
    if (boxes.includes(box) && box.choosing.press(what)) close(box);
  }

  function show(box: Box, part: Part): void {
    const { seat, place, choosing } = box;
    const rows = choices.rows(place);
    const keys = chooseKeys(seat.desktop.hasKeys ? seat.desktop.keyBindings : undefined, keyLayout());
    const shown = JSON.stringify([rows, choosing.row, keys, part]);
    if (shown === box.shown) return;
    box.shown = shown;
    // (over the place in words, beside the vehicle)
    Object.assign(box.root.style, { left: `${part.x + 12}px`, bottom: `${window.innerHeight - part.y - part.height + 84}px`, maxWidth: `${part.width - 24}px` });
    box.root.replaceChildren(
      titleRow(t('game.split.yourVehicle', { name: playerLabel(choices, place) }), closeButton(t('game.split.driveOn'), () => close(box))),
      choiceRows(rows, choosing.row, (row) => choices.step(place, row, 1)),
      Object.assign(document.createElement('div'), { className: 'small', textContent: t('game.split.chooseKeys', keys) }),
    );
  }

  // Escape closes one box, first that of somebody with keys
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.defaultPrevented || covered) return;
    const box = boxes.find(({ seat }) => seat.desktop.hasKeys) ?? boxes[0];
    if (!box) return;
    e.preventDefault();
    close(box);
  }, { signal });

  return {
    /** An action of `seat` on the split screen; true when it was for their box. */
    action(seat: Seat, a: Action): boolean {
      const box = boxOf(seat);
      if (a === 'vehicle-look' && game.seats.length > 1) {
        if (box) close(box);
        else open(seat);
        return true;
      }
      // (their other keys do nothing meanwhile, but the next vehicle is one of the choices)
      return !!box && a !== 'pause' && a !== 'settings' && a !== 'vehicle';
    },
    /** Whether `seat` chooses: their buttons are not the vehicle's. */
    busy: (seat: Seat): boolean => !!boxOf(seat),
    /** Whether the vehicle of `seat` stands still for their box: at once, or once it has landed. */
    holds(seat: Seat): boolean {
      const box = boxOf(seat);
      return !!box && (box.stands ||= box.driving.halt());
    },
    /** Per frame, before anybody drives. `taken`: something is over the game and takes the input. */
    update(now: number, taken: boolean, parts: readonly Part[]): void {
      covered = taken;
      hide(root, parts.length < 2);
      for (const box of boxes) {
        const { seat, place, choosing } = box;
        // (one player alone has no box: their vehicle would stand for ever)
        if (game.seats.length < 2 || game.seats[place] !== seat || !box.driving.active || game.races?.racing) {
          close(box);
          continue;
        }
        const pad = seat.gamepad.raw;
        if (covered) choosing.input.wait();
        else for (const p of seat.desktop.hasKeys ? choosing.input.keys(seat.desktop, now) : pad ? choosing.input.pad(pad, now) : []) press(box, p);
        if (parts[place] && boxes.includes(box)) show(box, parts[place]);
      }
    },
    dispose(): void {
      for (const box of boxes) close(box);
    },
  };
}
