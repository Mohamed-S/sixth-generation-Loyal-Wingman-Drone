import { Quaternion, Vector3 } from "three";
import { UP, clamp, clamp01, damp, forwardOf, rightOf, smoothstep, upOf } from "../core/math";

export interface FlightConfig {
  stallSpeed: number;
  cornerSpeed: number;
  thrust: number;
  abThrust: number;
  dragK: number;
  brakeDrag: number;
  maxPitchRate: number;
  maxRollRate: number;
  maxYawRate: number;
  bankTurnRate: number;
  response: number;
  ceiling: number;
}

export interface FlightState {
  position: Vector3;
  quaternion: Quaternion;
  velocity: Vector3;
  /** Angular rates: x = pitch (nose up +), y = yaw (nose right +), z = roll (right +). */
  rates: Vector3;
  speed: number;
  throttle: number;
  afterburner: boolean;
  stalled: boolean;
  sink: number;
  gLoad: number;
  gcas: boolean;
}

export interface FlightControls {
  pitch: number;
  roll: number;
  yaw: number;
  throttleDelta: number;
  afterburner: boolean;
  brake: boolean;
}

export interface FlightAssists {
  autoLevel: boolean;
  autoGcas: boolean;
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const _q = new Quaternion();
const _f = new Vector3();
const _u = new Vector3();
const _a = new Vector3();
const _br = new Vector3();
const _bu = new Vector3();

export function createFlightState(
  position = new Vector3(),
  quaternion = new Quaternion(),
  velocity = new Vector3(),
  speed = 230,
  throttle = 0.8,
): FlightState {
  forwardOf(quaternion, velocity).multiplyScalar(speed);
  return { position, quaternion, velocity, rates: new Vector3(), speed, throttle, afterburner: false, stalled: false, sink: 0, gLoad: 1, gcas: false };
}

/** Positive = right wing down. */
export function bankAngle(q: Quaternion) {
  rightOf(q, _br);
  upOf(q, _bu);
  return Math.atan2(-_br.y, _bu.y);
}

/** Rotate the nose toward the ground around the horizontal axis, regardless of bank. */
function pushNose(s: FlightState, amount: number) {
  forwardOf(s.quaternion, _f);
  _a.crossVectors(_f, UP);
  if (_a.lengthSq() < 1e-6) return;
  s.quaternion.premultiply(_q.setFromAxisAngle(_a.normalize(), -amount));
}

/** Steepest bank and climb the flight assist will command. */
export const MAX_BANK = 1.25;
export const MAX_CLIMB = 1.3;

/**
 * Arcade-sim flight model. Pure with respect to everything except `s`.
 *
 * Assisted (default): sideways stick sets a bank angle and the bank turns the jet;
 * up/down stick changes the climb angle regardless of bank.
 * Unassisted: classic body-axis rates, so full rolls and loops are possible.
 */
export function stepFlight(s: FlightState, c: FlightControls, cfg: FlightConfig, dt: number, assists: FlightAssists, groundHeight = 0) {
  s.throttle = clamp01(s.throttle + c.throttleDelta * dt * 0.55);
  s.afterburner = c.afterburner;

  let { pitch, roll } = c;
  const { yaw } = c;

  // Automatic ground-collision avoidance: take over briefly when impact is imminent.
  s.gcas = false;
  if (assists.autoGcas && s.velocity.y < -4) {
    const clearance = s.position.y - groundHeight - 14;
    if (clearance / -s.velocity.y < 2) {
      s.gcas = true;
      roll = 0;
      // Unassisted and inverted: roll upright first, or pulling would dive into the sea.
      pitch = assists.autoLevel || upOf(s.quaternion, _u).y > -0.2 ? 1 : 0;
    }
  }

  const authority = clamp(smoothstep(cfg.stallSpeed * 0.5, cfg.cornerSpeed, s.speed), 0.25, 1);
  s.rates.x = damp(s.rates.x, pitch * cfg.maxPitchRate * authority, cfg.response, dt);
  s.rates.y = damp(s.rates.y, yaw * cfg.maxYawRate * authority, cfg.response, dt);
  let turn = 0;

  if (assists.autoLevel) {
    const bank = bankAngle(s.quaternion);
    const wanted = roll * MAX_BANK;
    const error = Math.atan2(Math.sin(wanted - bank), Math.cos(wanted - bank));
    s.rates.z = damp(s.rates.z, clamp(error * 4.5, -cfg.maxRollRate, cfg.maxRollRate) * authority, cfg.response * 2, dt);
    s.quaternion.multiply(_q.setFromAxisAngle(Z, -s.rates.z * dt));

    // Banked lift turns the aircraft; pulling while banked tightens the turn.
    const lean = Math.sin(bankAngle(s.quaternion));
    turn = lean * cfg.bankTurnRate * authority * (1 + Math.max(0, pitch) * 0.45);
    s.quaternion.premultiply(_q.setFromAxisAngle(UP, -(turn + s.rates.y) * dt));

    const climb = Math.asin(clamp(forwardOf(s.quaternion, _f).y, -1, 1));
    const rate = Math.abs(pitch) < 0.05 ? -climb * 0.45 : s.rates.x;
    const next = clamp(climb + rate * dt, Math.min(-MAX_CLIMB, climb), Math.max(MAX_CLIMB, climb));
    pushNose(s, climb - next);
  } else {
    s.rates.z = damp(s.rates.z, roll * cfg.maxRollRate * authority, cfg.response * 1.3, dt);
    s.quaternion.multiply(_q.setFromAxisAngle(X, s.rates.x * dt));
    s.quaternion.multiply(_q.setFromAxisAngle(Y, -s.rates.y * dt));
    s.quaternion.multiply(_q.setFromAxisAngle(Z, -s.rates.z * dt));
    if (s.gcas && Math.abs(forwardOf(s.quaternion, _f).y) <= 0.9) {
      s.quaternion.multiply(_q.setFromAxisAngle(Z, clamp(bankAngle(s.quaternion) * 2, -3.5, 3.5) * dt));
    }
    if (upOf(s.quaternion, _u).y > -0.2) {
      turn = Math.sin(bankAngle(s.quaternion)) * cfg.bankTurnRate * 0.6 * authority;
      s.quaternion.premultiply(_q.setFromAxisAngle(UP, -turn * dt));
    }
  }

  if (s.position.y > cfg.ceiling && forwardOf(s.quaternion, _f).y > -0.25) pushNose(s, 0.6 * dt);

  s.stalled = s.speed < cfg.stallSpeed;
  if (s.stalled) {
    if (forwardOf(s.quaternion, _f).y > -0.6) pushNose(s, 0.8 * dt);
    s.sink = Math.min(45, s.sink + 28 * dt);
  } else {
    s.sink = damp(s.sink, 0, 2.5, dt);
  }

  s.quaternion.normalize();
  forwardOf(s.quaternion, _f);

  const thinAir = 1 - 0.7 * smoothstep(cfg.ceiling * 0.8, cfg.ceiling * 1.1, s.position.y);
  let accel = (s.throttle * cfg.thrust + (c.afterburner ? cfg.abThrust : 0)) * thinAir;
  accel -= cfg.dragK * s.speed * s.speed;
  accel -= (Math.abs(s.rates.x) + Math.abs(turn) * 0.5) * s.speed * 0.045;
  if (c.brake) accel -= cfg.brakeDrag;
  accel -= 9.81 * _f.y * 1.1;
  s.speed = clamp(s.speed + accel * dt, 35, 450);

  s.velocity.copy(_f).multiplyScalar(s.speed);
  s.velocity.y -= s.sink;
  s.position.addScaledVector(s.velocity, dt);
  s.gLoad = 1 + (((Math.abs(s.rates.x) + Math.abs(turn)) * s.speed) / 9.81) * 0.2;
}
