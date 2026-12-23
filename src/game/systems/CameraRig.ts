import { Quaternion, Vector3, type PerspectiveCamera } from "three";
import { UP, clamp, damp, forwardOf, smoothstep, upOf } from "../core/math";
import { terrainHeight } from "../render/Islands";
import type { CameraMode } from "../types";

export interface CameraSubject {
  position: Vector3;
  quaternion: Quaternion;
  speed: number;
  afterburner: boolean;
}

export interface CameraObstacle {
  position: Vector3;
  quaternion: Quaternion;
  cls: { boxes: { c: number[]; s: number[] }[] };
}

const INTRO_SECONDS = 3.4;

export class CameraRig {
  mode: CameraMode = "chase";
  shake = 0;
  shakeEnabled = true;
  private intro = 0;
  private orbit = 0;
  private readonly smoothed = new Quaternion();
  private readonly v = new Vector3();
  private readonly look = new Vector3();
  private readonly up = new Vector3();

  constructor(private readonly camera: PerspectiveCamera) {}

  reset(q: Quaternion) {
    this.smoothed.copy(q);
    this.shake = 0;
    this.intro = 0;
  }

  startIntro() {
    this.intro = INTRO_SECONDS;
  }

  skipIntro() {
    this.intro = 0;
  }

  get inIntro() {
    return this.intro > 0;
  }

  private setFov(target: number, dt: number) {
    // Portrait screens need a taller field of view to see anything sideways.
    const widen = this.camera.aspect < 1 ? Math.min(1.3, 1 + (1 - this.camera.aspect) * 0.5) : 1;
    const fov = damp(this.camera.fov, target * widen, 4, dt);
    if (Math.abs(fov - this.camera.fov) > 0.001) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Slow cinematic orbit for menus and the post-mission view. `shift` turns the
   * view so the subject sits to the right of a left-hand menu.
   */
  updateOrbit(dt: number, center: Vector3, radius: number, height: number, shift = 0) {
    this.orbit += dt * 0.11;
    this.camera.position.set(center.x + Math.sin(this.orbit) * radius, center.y + height, center.z + Math.cos(this.orbit) * radius);
    this.camera.position.y = Math.max(this.camera.position.y, 6);
    this.camera.up.copy(UP);
    this.camera.lookAt(center);
    if (shift && this.camera.aspect > 1.2) this.camera.rotateOnWorldAxis(UP, shift);
    this.setFov(58, dt);
  }

  update(dt: number, s: CameraSubject, obstacles: CameraObstacle[]) {
    const camera = this.camera;
    this.smoothed.slerp(s.quaternion, 1 - Math.exp(-dt * 5));
    if (this.intro > 0) this.intro = Math.max(0, this.intro - dt);

    const inCockpit = this.mode === "cockpit" && this.intro === 0;
    // The instruments are about a metre away, so the near plane has to come in.
    const near = inCockpit ? 0.45 : 1.2;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }

    if (inCockpit) {
      camera.position.set(0, 1.75, -4.4).applyQuaternion(s.quaternion).add(s.position);
      camera.quaternion.copy(s.quaternion);
      this.setFov(s.afterburner ? 82 : 76, dt);
    } else {
      const boost = clamp((s.speed - 210) * 0.025, 0, 5) + (s.afterburner ? 3 : 0);
      // High and level behind the jet, so it sits low and leaves the target area clear.
      // Stand further back on portrait screens so the jet does not fill the width.
      const back = camera.aspect < 1 ? 1 + (1 - camera.aspect) * 0.65 : 1;
      this.v.set(0, 8.4 * back, (27 + boost) * back).applyQuaternion(this.smoothed).add(s.position);
      forwardOf(this.smoothed, this.look).multiplyScalar(110).add(s.position);
      this.look.addScaledVector(upOf(this.smoothed, this.up), 7.6 * back);
      upOf(this.smoothed, this.up).multiplyScalar(0.62).addScaledVector(UP, 0.38);
      if (this.up.lengthSq() < 0.04) upOf(this.smoothed, this.up);
      this.up.normalize();

      if (this.intro > 0) {
        // Sweep from a front quarter view round to the chase position.
        const p = smoothstep(0, 1, 1 - this.intro / INTRO_SECONDS);
        const angle = (1 - p) * 2.6;
        const radius = 25 + (1 - p) * 30;
        const offset = new Vector3(Math.sin(angle) * radius, 5.6 + (1 - p) * 4, Math.cos(angle) * radius);
        this.v.copy(offset.applyQuaternion(this.smoothed)).add(s.position);
        this.look.lerpVectors(s.position, this.look, p * p);
      }

      camera.position.copy(this.v);
      this.avoid(obstacles);
      camera.up.copy(this.up);
      camera.lookAt(this.look);
      this.setFov(66 + (s.afterburner ? 11 : 0) + clamp((s.speed - 230) * 0.02, 0, 4), dt);
    }

    if (this.shake > 0.002) {
      if (this.shakeEnabled) {
        const a = this.shake * 0.7;
        camera.position.x += (Math.random() - 0.5) * a;
        camera.position.y += (Math.random() - 0.5) * a;
        camera.rotateZ((Math.random() - 0.5) * this.shake * 0.02);
      }
      this.shake *= Math.exp(-dt * 7);
    }
  }

  /** Smooth cinematic camera for watching AI-piloted aircraft or carrier deck launches. */
  updateSpectator(
    dt: number,
    position: Vector3,
    quaternion: Quaternion,
    obstacles: CameraObstacle[],
    lookAtPoint?: Vector3,
    distance = 32,
    height = 7.5,
  ) {
    const camera = this.camera;
    this.smoothed.slerp(quaternion, 1 - Math.exp(-dt * 4.5));
    this.v.set(0, height, distance).applyQuaternion(this.smoothed).add(position);
    camera.position.lerp(this.v, 1 - Math.exp(-dt * 5.5));
    this.avoid(obstacles);
    if (lookAtPoint) this.look.lerp(lookAtPoint, 1 - Math.exp(-dt * 5.5));
    else {
      forwardOf(this.smoothed, this.look).multiplyScalar(90).add(position);
      this.look.y += 2;
    }
    camera.up.lerp(UP, 1 - Math.exp(-dt * 4)).normalize();
    camera.lookAt(this.look);
    this.setFov(62, dt);
    if (this.shake > 0.002) this.shake *= Math.exp(-dt * 7);
  }

  /** Keep the camera above the sea and outside ship geometry. */
  private avoid(obstacles: CameraObstacle[]) {
    const p = this.camera.position;
    p.y = Math.max(p.y, 4, terrainHeight(p.x, p.z) + 6);
    const local = new Vector3();
    const inverse = new Quaternion();
    for (const o of obstacles) {
      if (p.distanceToSquared(o.position) > 220 * 220) continue;
      local.copy(p).sub(o.position).applyQuaternion(inverse.copy(o.quaternion).invert());
      for (const b of o.cls.boxes) {
        const inside = [0, 1, 2].every((i) => Math.abs(local.getComponent(i) - b.c[i]) < b.s[i] / 2 + 3);
        if (inside) p.y = Math.max(p.y, o.position.y + b.c[1] + b.s[1] / 2 + 4);
      }
    }
  }
}
