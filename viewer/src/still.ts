import type { Object3D } from 'three';

/**
 * For what stays where it is: three.js works out the place of every object again in each frame, and with a group that
 * of all that is in it. For the still parts of a map (well over a thousand) that took 1 to 3 ms in every frame. A
 * thing that is moved by hand later is `still` once more; what is put into a still group is placed by itself.
 */
export function still<T extends Object3D>(o: T): T {
  // (this also marks it, so that it and all in it are placed once more)
  o.updateMatrix();
  o.matrixAutoUpdate = false;
  return o;
}

/**
 * For what is hidden most of the time, such as the vehicles that nobody drives: three.js places all its parts in every
 * frame, seen or not. This one rests while it is hidden, and is placed as a whole when it shows again. Who asks for its
 * places while it is hidden calls `updateMatrixWorld(true)`, as ever.
 */
export function restsHidden<T extends Object3D>(o: T): T {
  const place = o.updateMatrixWorld;
  let rested = false;
  o.updateMatrixWorld = function (this: Object3D, force?: boolean): void {
    if (!this.visible && !force) {
      rested = true;
      return;
    }
    place.call(this, force || rested);
    rested = false;
  };
  return o;
}
