/**
 * The person on a motorbike or in the go-kart: hips, a torso that leans, and arms and legs that reach for the grips and
 * the pegs or pedals, posed every frame (two-bone limbs). What the person wears comes from the look (bike-naked.ts).
 */
import { Group, Matrix4, Mesh, SphereGeometry, type BufferGeometry, type Material, type Vector3 } from 'three';
import { Limb, solveLimb, v3 } from './bike-parts.ts';

type Piece = readonly [BufferGeometry, Material];

/** The rider's limbs: cylinders 1 m long along y, a boot (origin a little over the peg, forward −z) and the joints' materials. */
export interface RiderLimbs {
  arm: Piece;
  forearm: Piece;
  thigh: Piece;
  shin: Piece;
  boot: Piece;
  glove: Material;
  elbow: Material;
  knee: Material;
}

export const UPPER_ARM = 0.3;
export const FOREARM = 0.3;
const THIGH = 0.44;
const SHIN = 0.46;

export class Rider {
  readonly root = new Group();
  readonly pelvis = new Group();
  readonly torso = new Group();
  /** The camera is at the rider's eyes: the torso, the head and the upper arms are hidden. */
  firstPerson = false;
  private readonly limbs: { upper: Limb; fore: Limb; thigh: Limb; shin: Limb; hand: Mesh; knee: Mesh; elbow: Mesh; boot: Mesh }[] = [];
  private readonly inv = new Matrix4();

  constructor() {
    this.root.name = 'rider';
    this.root.add(this.pelvis);
    this.pelvis.add(this.torso);
  }

  /** The arms and legs; `ball` is the shape of the joints, `toeDown` the boots' tilt. */
  addLimbs(r: RiderLimbs, ball: SphereGeometry, toeDown: number): void {
    for (let i = 0; i < 2; i++) {
      const hand = new Mesh(ball, r.glove);
      hand.scale.setScalar(0.048);
      const elbow = new Mesh(ball, r.elbow);
      elbow.scale.setScalar(0.046);
      const knee = new Mesh(ball, r.knee);
      knee.scale.set(0.062, 0.066, 0.062);
      const boot = new Mesh(...r.boot);
      boot.rotation.x = -toeDown;
      const limb = { upper: new Limb(...r.arm), fore: new Limb(...r.forearm), thigh: new Limb(...r.thigh), shin: new Limb(...r.shin), hand, knee, elbow, boot };
      this.root.add(limb.upper.mesh, limb.fore.mesh, limb.thigh.mesh, limb.shin.mesh, hand, knee, elbow, boot);
      this.limbs.push(limb);
    }
  }

  /** One side's arm and leg (0 left, 1 right), in the rider's frame: the hand at `hand`, the foot at `foot`, elbow and knee bent towards their poles. */
  reach(i: number, hand: Vector3, foot: Vector3, elbowPole: Vector3, kneePole: Vector3): void {
    const s = i ? 1 : -1;
    const l = this.limbs[i]!;
    this.torso.updateMatrixWorld(true);
    const toRider = this.inv.copy(this.root.matrixWorld).invert();
    const shoulder = this.torso.localToWorld(v3(s * 0.2, 0.5, 0.0)).applyMatrix4(toRider);
    const hip = this.pelvis.localToWorld(v3(s * 0.11, 0, 0)).applyMatrix4(toRider);
    const elbow = solveLimb(shoulder, hand, UPPER_ARM, FOREARM, elbowPole);
    l.upper.set(shoulder, elbow);
    l.upper.mesh.visible = l.elbow.visible = !this.firstPerson;
    l.fore.set(elbow, hand);
    l.elbow.position.copy(elbow);
    l.hand.position.copy(hand);
    const knee = solveLimb(hip, foot, THIGH, SHIN, kneePole);
    l.thigh.set(hip, knee);
    l.shin.set(knee, foot);
    l.knee.position.copy(knee);
    l.boot.position.set(foot.x, foot.y - 0.02, foot.z - 0.04);
  }
}
