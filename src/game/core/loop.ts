/**
 * Fixed-timestep loop. Simulation advances in constant steps; rendering receives
 * `alpha` so it can interpolate between the last two simulation states.
 */
export class Loop {
  private raf = 0;
  private last = 0;
  private lastRender = 0;
  private acc = 0;
  maxFps: number | null = null;

  constructor(
    private readonly step: number,
    private readonly update: (dt: number) => void,
    private readonly render: (alpha: number, frameDt: number) => void,
  ) {}

  start() {
    if (this.raf) return;
    this.last = performance.now();
    this.lastRender = this.last;
    this.acc = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.maxFps && this.maxFps > 0) {
      const minMs = 1000 / this.maxFps - 1.5;
      if (now - this.lastRender < minMs) return;
    }
    const frameDt = Math.min(Math.max((now - this.last) / 1000, 0), 0.1);
    this.last = now;
    this.lastRender = now;
    this.acc += frameDt;
    let steps = 0;
    while (this.acc >= this.step && steps < 5) {
      this.update(this.step);
      this.acc -= this.step;
      steps++;
    }
    if (steps === 5) this.acc = 0;
    this.render(this.acc / this.step, frameDt);
  };
}
