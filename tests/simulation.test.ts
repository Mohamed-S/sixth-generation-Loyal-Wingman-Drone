/** Runs whole missions headlessly with a scripted pilot. */
import { describe, expect, it } from "vitest";
import { makeWorld, play } from "./bot";

const finite = (world: ReturnType<typeof makeWorld>) =>
  [...world.friendlies, ...world.hostiles, ...world.ships].every((o) =>
    Number.isFinite(o.position.x + o.position.y + o.position.z + o.quaternion.x + o.quaternion.w),
  );

describe("simulation", () => {
  it("completes the first mission and scores it", () => {
    const world = makeWorld(1, "rookie");
    const mission = play(world, 300);
    expect(mission.state).toBe("success");
    const result = mission.result();
    expect(result.total).toBeGreaterThan(3000);
    expect(result.lines.length).toBeGreaterThan(3);
    world.dispose();
  });

  it.each([2, 3, 4, 5, 6, 7, 8])("runs level %i without errors or invalid state", (level) => {
    const world = makeWorld(level);
    play(world, 75);
    expect(finite(world)).toBe(true);
    expect(world.mission.score.total).toBeGreaterThanOrEqual(0);
    world.dispose();
  });

  it("keeps five wingmen clear of each other in formation", () => {
    const world = makeWorld(3);
    const idle = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, brake: false, gun: false };
    let closest = Infinity;
    for (let i = 0; i < 60 * 12; i++) {
      // A gentle weave for the leader to drag the formation around.
      world.update(1 / 60, { ...idle, roll: Math.sin(i / 90) * 0.5 });
      if (i < 60) continue;
      const planes = world.friendlies.filter((p) => p.alive);
      for (let a = 0; a < planes.length; a++) {
        for (let b = a + 1; b < planes.length; b++) closest = Math.min(closest, planes[a].position.distanceTo(planes[b].position));
      }
    }
    expect(world.wingmen.aliveCount).toBe(5);
    expect(closest).toBeGreaterThan(9);
    world.dispose();
  });
});
