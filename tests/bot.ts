/** Scripted pilot used to exercise the simulation headlessly and to sanity-check balance. */
import { Scene, Vector3 } from "three";
import { CAMPAIGN, DIFFICULTY } from "../src/game/config";
import { EventBus } from "../src/game/core/events";
import { clamp } from "../src/game/core/math";
import { targetPosition } from "../src/game/entities";
import { applyDifficulty, levelFor } from "../src/game/logic/levels";
import { AircraftFactory } from "../src/game/render/models/aircraft";
import { ShipFactory } from "../src/game/render/models/ships";
import { noiseTexture } from "../src/game/render/textures";
import type { Action, DifficultyId, InputFrame } from "../src/game/types";
import { World } from "../src/game/World";

const aircraft = new AircraftFactory();
const ships = new ShipFactory(aircraft);

export function makeWorld(levelNumber: number, difficulty: DifficultyId = "veteran") {
  const preset = DIFFICULTY[difficulty];
  return new World(new Scene(), {
    level: applyDifficulty(levelFor(levelNumber, CAMPAIGN), preset),
    levelNumber,
    mode: "mission",
    scoreMultiplier: preset.score,
    assist: true,
    autoGcas: true,
    events: new EventBus(),
    aircraft,
    ships,
    noise: noiseTexture(),
  });
}

export function createBot(world: World) {
  let extend = 0;
  let clock = 0;
  const local = new Vector3();
  return (dt: number): InputFrame => {
    clock += dt;
    const player = world.player;
    const plane = player.plane;
    const input: InputFrame = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 1, afterburner: false, brake: false, gun: false };
    const actions: Action[] = [];
    const target = player.target;
    const scanShip = world.ships.find((s) => !s.scanned && !s.sunk);
    const scanning = world.level.objectives.some((o) => o.type === "scan");
    const goal = scanning && scanShip ? scanShip.position : target ? targetPosition(target) : null;

    if (goal) {
      const aim = goal.clone();
      const flat = Math.hypot(aim.x - plane.position.x, aim.z - plane.position.z);
      const surface = scanning || target?.kind === "zone";
      if (surface) aim.y = flat > (scanning ? 1200 : 2200) ? 320 : Math.max(aim.y, 40);
      extend -= dt;
      if (surface && flat < 800) extend = 9;
      if (extend > 0) {
        aim.set(plane.position.x * 2 - goal.x, 450, plane.position.z * 2 - goal.z);
      }
      local.copy(aim).sub(plane.position).applyQuaternion(plane.quaternion.clone().invert()).normalize();
      const yawError = Math.atan2(local.x, -local.z);
      input.roll = clamp(yawError * 1.6, -1, 1);
      input.pitch = clamp(local.y * 3 + Math.abs(local.x) * 0.3, -1, 1);
      if (Math.abs(yawError) > 1.4) input.pitch = 0.7;

      const distance = plane.position.distanceTo(goal);
      if (target && player.lock >= 1 && clock % 1.2 < dt) actions.push("missile");
      if (target?.kind === "zone" && flat < 2000 && flat > 600 && plane.position.y > 200 && clock % 1.5 < dt) actions.push("bomb");
      if (target && Math.abs(yawError) < 0.07 && Math.abs(local.y) < 0.07 && distance < 1000 && !scanning) input.gun = true;
    }
    if (plane.position.y < 130) input.pitch = Math.max(input.pitch, 0.6);
    for (const ship of world.ships) {
      if (plane.position.distanceTo(ship.position) < 550 && plane.position.y < 260) input.pitch = 1;
    }
    if (world.weapons.nearestIncoming(plane) < 800 && clock % 0.9 < dt) actions.push("flare");
    if (clock % 25 < dt) actions.push("cmdCover");
    if (clock % 25 > 12 && clock % 25 < 12 + dt && target?.kind === "zone" && !scanning) actions.push("cmdAttack");
    world.queue(actions);
    return input;
  };
}

export function play(world: World, seconds: number) {
  const bot = createBot(world);
  const dt = 1 / 60;
  let steps = 0;
  const max = Math.round(seconds / dt);
  while (steps < max && world.mission.state === "active") {
    world.update(dt, bot(dt));
    steps++;
  }
  return world.mission;
}
