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
