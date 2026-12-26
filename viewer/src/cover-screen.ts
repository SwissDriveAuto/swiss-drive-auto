/** The engine's own screen over the game while something is prepared (`LoadingScreen.jump` with a text), for a host without one. */
import type { JumpScreen } from './jump-wait.ts';

export function coverScreen(container: HTMLElement, text: string): JumpScreen {
  const make = (className: string, ...children: Node[]): HTMLElement => {
    const e = document.createElement('div');
    e.className = className;
    e.append(...children);
    return e;
  };
  const fill = make('cover-fill');
  const label = make('cover-text');
  label.textContent = text;
  const screen = make('cover-screen', label, make('cover-track', fill));
  screen.setAttribute('role', 'status');
  container.append(screen);
  return {
    progress: (share) => void (fill.style.width = `${(share * 100).toFixed(1)}%`),
    done: () => screen.remove(),
  };
}
