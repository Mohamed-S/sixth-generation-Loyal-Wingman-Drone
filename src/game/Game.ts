import { ACESFilmicToneMapping, FogExp2, PerspectiveCamera, SRGBColorSpace, Scene, Vector3, WebGLRenderer, type Texture } from "three";
import type { UIStore } from "../ui/store";
import { CAMPAIGN, DIFFICULTY } from "./config";
import { AssetManager } from "./core/assets";
import { EventBus } from "./core/events";
import { Loop } from "./core/loop";
import { clamp, rightOf } from "./core/math";
import { recordResult, writeSave, type Settings } from "./core/save";
import { Hud, type HudOptions } from "./hud/Hud";
import { ATTRACT, FREE_FLIGHT, applyDifficulty, levelFor } from "./logic/levels";
import { Environment } from "./render/Environment";
import { createIslands } from "./render/Islands";
import { AircraftFactory } from "./render/models/aircraft";
import { ShipFactory } from "./render/models/ships";
import { Ocean } from "./render/Ocean";
import { PostFX } from "./render/PostFX";
import { noiseTexture } from "./render/textures";
import { AudioSystem } from "./systems/Audio";
import { CameraRig } from "./systems/CameraRig";
import { InputSystem } from "./systems/Input";
import type { Action, InputFrame, WorldMode } from "./types";
import { World } from "./World";

const STEP = 1 / 60;
const NEUTRAL: InputFrame = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, brake: false, gun: false };

/** Application shell: renderer, loop, screens, and the glue between systems and UI. */
export class Game {
  readonly input = new InputSystem();
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(66, 1, 1.2, 80000);
  private readonly rig = new CameraRig(this.camera);
  private readonly events = new EventBus();
  private readonly audio = new AudioSystem();
  private readonly hud: Hud;
  private readonly loop: Loop;
  private renderer: WebGLRenderer | null = null;
  private assets: AssetManager | null = null;
  private env!: Environment;
  private ocean!: Ocean;
  private islands: { dispose(): void } | null = null;
  private postfx: PostFX | null = null;
  private world: World | null = null;
  private disposed = false;
  private time = 0;
  private damage = 0;
  private pixelRatio = 1;
  private maxPixelRatio = 1;
  private bloom = true;
  private stats = { frames: 0, time: 0, cpu: 0, smooth: 0 };
  private readonly right = new Vector3();
  private readonly orbitCenter = new Vector3();

  constructor(private readonly container: HTMLElement, hudCanvas: HTMLCanvasElement, readonly store: UIStore) {
    this.hud = new Hud(hudCanvas);
    this.loop = new Loop(STEP, this.update, this.render);
  }

  async init() {
    const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.info.autoReset = false;
    renderer.domElement.className = "block h-full w-full touch-none";
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const assets = new AssetManager();
    this.assets = assets;
    const labels: Record<string, string> = { noise: "Generating sea and sky", aircraft: "Building aircraft", ships: "Building the fleet", ready: "Ready" };
    await assets.load(
      [
        { id: "noise", type: "procedural", build: noiseTexture },
        { id: "aircraft", type: "procedural", build: () => new AircraftFactory() },
        { id: "ships", type: "procedural", build: () => new ShipFactory(assets.get<AircraftFactory>("aircraft")) },
      ],
      (progress, id) => this.store.setState({ progress: progress * 0.9, progressLabel: labels[id] ?? id }),
    );
    if (this.disposed) return;

    this.env = new Environment(this.scene, assets.get<Texture>("noise"), renderer);
    this.ocean = new Ocean(this.scene, this.env);
    this.islands = createIslands(this.scene);
    this.postfx = new PostFX(renderer, this.scene, this.camera);
    this.subscribe();
    this.input.attach();
    window.addEventListener("resize", this.resize);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("touchstart", this.onFirstTouch, { passive: true });
    renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.applySettings(this.store.getState().save.settings);
    this.loadWorld(0, "attract");
    this.resize();
    this.store.setState({ screen: "menu", progress: 1 });
    this.loop.start();
    // Handle for automated tests and trailer capture.
    (window as unknown as { __sixgen?: Game }).__sixgen = this;
  }

  private subscribe() {
    const bus = this.events;
    bus.on("sfx", ({ name, position, gain }) => {
      if (position) this.audio.playAt(name, position, this.camera.position, rightOf(this.camera.quaternion, this.right), gain);
      else this.audio.play(name, gain);
    });
    bus.on("radio", ({ from, text, tone }) => {
      this.hud.radio(from, text, tone);
      this.audio.play("radio");
    });
    bus.on("score", ({ label, points }) => this.hud.score(label, points));
    bus.on("notice", ({ text, tone }) => this.hud.notice(text, tone));
    bus.on("shake", ({ amount }) => (this.rig.shake = Math.min(1.8, Math.max(this.rig.shake, amount))));
    bus.on("damage", ({ amount }) => (this.damage = Math.min(0.9, this.damage + 0.25 + amount * 0.015)));
  }

  // ---------------------------------------------------------------- screens

  private loadWorld(levelNumber: number, mode: WorldMode) {
    const assets = this.assets!;
    const { settings } = this.store.getState().save;
    const preset = DIFFICULTY[settings.difficulty];
    const level =
      mode === "attract" ? ATTRACT : mode === "free" ? FREE_FLIGHT : applyDifficulty(levelFor(levelNumber, CAMPAIGN), preset);
    this.world?.dispose();
    this.env.apply(level.timeOfDay);
    this.world = new World(this.scene, {
      level,
      levelNumber,
      mode,
      scoreMultiplier: preset.score,
      assist: settings.assist,
      autoGcas: settings.autoGcas,
      events: this.events,
      aircraft: assets.get<AircraftFactory>("aircraft"),
      ships: assets.get<ShipFactory>("ships"),
      noise: assets.get<Texture>("noise"),
    });
    const fog = this.scene.fog as FogExp2;
    this.world.setFog(fog.color, fog.density);
    this.hud.reset();
    this.rig.reset(this.world.player.plane.quaternion);
    this.input.reset();
    this.damage = 0;
  }

  openBriefing(level: number) {
    this.audio.unlock();
    this.audio.play("ui");
    this.loadWorld(level, "mission");
    this.store.setState({ screen: "briefing", level, free: false, result: null });
  }

  launch() {
    const world = this.world;
    if (!world) return;
    this.begin();
    this.events.emit("radio", { from: "OVERLORD", text: world.level.radio });
  }

  freeFlight() {
    this.audio.unlock();
    this.loadWorld(0, "free");
    this.store.setState({ free: true, result: null });
    this.begin();
    this.events.emit("radio", { from: "OVERLORD", text: FREE_FLIGHT.radio });
  }

  private begin() {
    this.audio.unlock();
    this.audio.play("ui");
    (document.activeElement as HTMLElement | null)?.blur();
    this.input.reset();
    this.rig.startIntro();
    this.store.setState({ screen: "playing" });
  }

  pause() {
    if (this.store.getState().screen !== "playing") return;
    this.input.reset();
    this.store.setState({ screen: "paused" });
    this.audio.suspend();
  }

  resume() {
    this.audio.unlock();
    this.input.reset();
    (document.activeElement as HTMLElement | null)?.blur();
    this.store.setState({ screen: "playing" });
  }

  restart() {
    const { free, level } = this.store.getState();
    if (free) return this.freeFlight();
    this.openBriefing(level);
    this.launch();
  }

  quit() {
    this.audio.unlock();
    this.loadWorld(0, "attract");
    this.store.setState({ screen: "menu", free: false, result: null, level: this.store.getState().save.unlocked });
  }

  private finishMission() {
    const result = this.world!.mission.result();
    const save = recordResult(this.store.getState().save, result.level, result.total, result.rank, result.success);
    writeSave(save);
    this.input.reset();
    this.store.setState({ screen: "debrief", result, save });
  }

  updateSettings(patch: Partial<Settings>) {
    const current = this.store.getState().save;
    const save = { ...current, settings: { ...current.settings, ...patch } };
    writeSave(save);
    this.store.setState({ save });
    this.applySettings(save.settings);
    const world = this.world;
    if (world) {
      world.options.assist = save.settings.assist;
      world.options.autoGcas = save.settings.autoGcas;
    }
  }

  private applySettings(settings: Settings) {
    this.input.invertPitch = settings.invertPitch;
    this.rig.shakeEnabled = settings.shake;
    this.audio.setVolumes(settings.master, settings.music, settings.sfx);
    if (this.renderer) this.resize();
  }

  toggleMute() {
    const muted = !this.store.getState().muted;
    this.audio.unlock();
    this.audio.setMuted(muted);
    this.store.setState({ muted });
  }

  press(action: Action) {
    this.audio.unlock();
    this.input.press(action);
  }

  skipIntro() {
    this.rig.skipIntro();
  }

  /** Advance the simulation without rendering (automated tests, trailer set-up). */
  simulate(seconds: number, input: Partial<InputFrame> = {}) {
    const frame = { ...NEUTRAL, ...input };
    this.rig.skipIntro();
    for (let i = 0; i < seconds / STEP && this.world; i++) this.world.update(STEP, frame);
    this.rig.reset(this.world!.player.plane.quaternion);
  }

  get isDisposed() {
    return this.disposed;
  }

  get currentWorld() {
    return this.world;
  }

  // ---------------------------------------------------------------- loop

  private update = (dt: number) => {
    const world = this.world;
    if (!world) return;
    const { screen } = this.store.getState();
    if (screen === "playing") {
      const frame = this.input.frame();
      if (this.rig.inIntro && frame.gun) this.rig.skipIntro();
      world.update(dt, this.rig.inIntro ? NEUTRAL : frame);
      const { mission } = world;
      if (world.options.mode === "mission" && mission.state !== "active" && mission.endTimer > 3.8) this.finishMission();
    } else if (screen === "menu" || screen === "debrief") {
      world.update(dt, NEUTRAL);
    }
  };

  private handleActions() {
    const actions = this.input.takeActions();
    if (!actions.length) return;
    const forWorld: Action[] = [];
    for (const action of actions) {
      const { screen, save } = this.store.getState();
      if (action === "debug") this.updateSettings({ debug: !save.settings.debug });
      else if (action === "mute") this.toggleMute();
      else if (action === "pause") {
        if (screen === "playing") this.pause();
        else if (screen === "paused") this.resume();
      } else if (screen === "playing") {
        if (this.rig.inIntro) this.rig.skipIntro();
        else if (action === "camera") this.rig.mode = this.rig.mode === "chase" ? "cockpit" : "chase";
        else forWorld.push(action);
      }
    }
    if (forWorld.length) this.world?.queue(forWorld);
  }

  private render = (alpha: number, frameDt: number) => {
    const world = this.world;
    const renderer = this.renderer;
    if (!world || !renderer) return;
    const started = performance.now();
    this.input.pollGamepad();
    this.handleActions();

    const state = this.store.getState();
    const { screen } = state;
    const playing = screen === "playing";
    const paused = screen === "paused";
    this.input.capture = playing;
    if (!paused) this.time += frameDt;

    // A world swapped in this frame may not have stepped yet, hence alpha = 1 when frozen.
    world.sync(paused || screen === "briefing" ? 1 : alpha, this.camera.position);
    const plane = world.player.plane;
    const visual = plane.model.group;

    if (screen === "menu") this.rig.updateOrbit(frameDt, visual.position, 40, 7, 0.36);
    else if (screen === "briefing") this.rig.updateOrbit(frameDt * 0.6, visual.position, 38, 6);
    else if (screen === "debrief" || !plane.alive) {
      this.orbitCenter.copy(visual.position);
      this.rig.updateOrbit(frameDt, this.orbitCenter, 85, 26);
    } else if (playing) {
      const { flight } = world.player;
      this.rig.update(frameDt, { position: visual.position, quaternion: visual.quaternion, speed: flight.speed, afterburner: flight.afterburner }, world.ships);
    }
    world.player.setCockpit(this.rig.mode === "cockpit" && (playing || paused) && !this.rig.inIntro && plane.alive);

    this.env.update(this.camera, this.time);
    this.ocean.update(this.camera);

    this.damage *= Math.exp(-frameDt * 2.2);
    const critical = playing && plane.alive && plane.hp < 30 ? 0.2 + Math.sin(this.time * 6) * 0.1 : 0;
    const speedBlur = playing && world.player.flight.afterburner ? 1 : 0;

    renderer.info.reset();
    if (this.bloom && this.postfx) this.postfx.render(Math.max(this.damage, critical), speedBlur);
    else renderer.render(this.scene, this.camera);

    if (playing || paused) {
      const { settings } = state.save;
      const options: HudOptions = {
        color: settings.hudColor,
        scale: settings.hudScale,
        touch: state.touch,
        cockpit: this.rig.mode === "cockpit",
        dt: paused ? 0 : frameDt,
      };
      if (this.rig.inIntro) this.hud.intro(world, options);
      else this.hud.draw(world, this.camera, options);
    } else {
      this.hud.clear();
    }

    this.updateAudio(frameDt, world, playing);
    this.measure(frameDt, performance.now() - started);
  };

  private updateAudio(dt: number, world: World, playing: boolean) {
    const player = world.player;
    const live = playing && player.plane.alive && world.mission.state === "active";
    const incoming = live ? world.weapons.nearestIncoming(player.plane) : Infinity;
    let intensity = this.store.getState().screen === "menu" ? 0.12 : 0.22;
    if (live && world.options.mode === "mission") {
      for (const h of world.hostiles) {
        if (h.alive && h.position.distanceTo(player.plane.position) < 2500) intensity = Math.max(intensity, 0.65);
      }
      if (world.defense.tracked) intensity = Math.max(intensity, 0.75);
      if (incoming < Infinity) intensity = 1;
      if (this.input.frame().gun) intensity = Math.max(intensity, 0.6);
    }
    const scanning = live ? world.mission.scanning : null;
    this.audio.update(dt, {
      playing: playing && player.plane.alive,
      throttle: player.flight.throttle,
      afterburner: player.flight.afterburner,
      speed: player.flight.speed,
      lockProgress:
        live && world.options.mode === "mission" && !(world.mission.isScanMission && player.target?.kind === "zone" && !player.target.ship.scanned)
          ? player.lock
          : 0,
      scanProgress: scanning ? scanning.scan : 0,
      missileWarning: incoming < Infinity,
      painted: live && world.defense.status !== "hidden",
      tracked: live && world.defense.tracked,
      stall: live && player.flight.stalled,
      pullUp: live && player.pullUp,
      intensity,
    });
  }

  /** FPS/draw-call readout plus automatic resolution scaling. */
  private measure(frameDt: number, cpu: number) {
    const s = this.stats;
    s.frames++;
    s.time += frameDt;
    s.cpu += cpu;
    if (s.time < 0.75) return;
    const fps = s.frames / s.time;
    const { save, screen } = this.store.getState();
    const info = this.renderer!.info;
    if (save.settings.debug) {
      const world = this.world!;
      this.store.setState({
        debug: {
          fps: Math.round(fps),
          ms: Math.round((s.cpu / s.frames) * 10) / 10,
          calls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          pixelRatio: Math.round(this.pixelRatio * 100) / 100,
          bloom: this.bloom,
          entities:
            world.ships.length + world.wingmen.aliveCount + world.interceptors.aliveCount + world.weapons.missiles.filter((m) => m.active).length + 1,
        },
      });
    }
    s.frames = 0;
    s.time = 0;
    s.cpu = 0;

    if (save.settings.quality !== "auto" || screen !== "playing" || document.hidden) return;
    if (fps < 46) {
      s.smooth = 0;
      if (this.pixelRatio > 0.75) {
        this.pixelRatio = Math.max(0.7, this.pixelRatio - 0.2);
        this.applySize();
      } else {
        this.bloom = false;
      }
    } else if (fps > 57 && ++s.smooth >= 8) {
      s.smooth = 0;
      if (!this.bloom) this.bloom = true;
      else if (this.pixelRatio < this.maxPixelRatio) {
        this.pixelRatio = Math.min(this.maxPixelRatio, this.pixelRatio + 0.15);
        this.applySize();
      }
    }
  }

  // ---------------------------------------------------------------- window

  private resize = () => {
    const { save, touch } = this.store.getState();
    const dpr = window.devicePixelRatio || 1;
    const quality = save.settings.quality;
    this.maxPixelRatio = Math.min(dpr, quality === "low" ? 1 : quality === "high" ? 2 : touch ? 1.5 : 1.75);
    this.pixelRatio = this.maxPixelRatio;
    this.bloom = quality !== "low";
    this.applySize();
  };

  private applySize() {
    const renderer = this.renderer;
    if (!renderer) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.pixelRatio = clamp(this.pixelRatio, 0.6, 2);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.setSize(width, height, false);
    this.postfx?.setSize(width, height, this.pixelRatio);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.hud.resize(width, height, Math.min(window.devicePixelRatio || 1, 2));
  }

  private onVisibility = () => {
    if (document.hidden) {
      this.pause();
      this.audio.suspend();
    } else if (this.store.getState().screen !== "paused" && this.world) {
      this.audio.unlock();
    }
  };

  private onFirstTouch = () => {
    if (!this.store.getState().touch) this.store.setState({ touch: true });
  };

  private onPointerDown = (e: PointerEvent) => {
    this.audio.unlock();
    const world = this.world;
    if (!world || this.store.getState().screen !== "playing") return;
    if (this.rig.inIntro) return this.rig.skipIntro();
    const rect = this.renderer!.domElement.getBoundingClientRect();
    world.player.selectAt(e.clientX - rect.left, e.clientY - rect.top, this.camera, rect.width, rect.height);
  };

  dispose() {
    this.disposed = true;
    this.loop.stop();
    this.input.detach();
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("touchstart", this.onFirstTouch);
    this.world?.dispose();
    this.world = null;
    this.ocean?.dispose();
    this.islands?.dispose();
    this.env?.dispose();
    this.postfx?.dispose();
    this.assets?.dispose();
    this.audio.dispose();
    this.events.clear();
    this.hud.clear();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer.domElement.remove();
      this.renderer = null;
    }
  }
}
