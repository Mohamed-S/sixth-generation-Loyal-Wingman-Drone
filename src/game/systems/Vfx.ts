import {
  AdditiveBlending,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
  type Texture,
  type Vector3,
} from "three";
import { rand } from "../core/math";
import { OUTPUT_CHUNKS } from "../render/shaders";

interface SharedUniforms {
  uTime: { value: number };
  uNoise: { value: Texture };
  uFogColor: { value: Color };
  uFogDensity: { value: number };
}

/** GPU-animated billboard particles in a ring buffer: the CPU only writes on spawn. */
class ParticleLayer {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly attributes: InstancedBufferAttribute[] = [];
  private next = 0;
  private dirtyFrom = 0;
  private dirtyCount = 0;

  constructor(private readonly capacity: number, additive: boolean, uniforms: SharedUniforms) {
    const quad = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("uv", quad.getAttribute("uv"));
    const layout: [string, number][] = [["aStart", 3], ["aVel", 3], ["aLife", 2], ["aSize", 2], ["aColor0", 3], ["aColor1", 3], ["aParams", 4]];
    for (const [name, size] of layout) {
      const attribute = new InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      this.attributes.push(attribute);
    }
    const life = this.attributes[2];
    for (let i = 0; i < capacity; i++) life.setXY(i, -1000, 1);
    geometry.instanceCount = capacity;

    const material = new ShaderMaterial({
      uniforms: uniforms as unknown as ShaderMaterial["uniforms"],
      defines: additive ? { ADDITIVE: "" } : {},
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aStart, aVel, aColor0, aColor1;
        attribute vec2 aLife, aSize;
        attribute vec4 aParams; // alpha, drag, gravity, rotation
        uniform float uTime;
        varying vec2 vUv;
        varying vec4 vColor;
        varying float vDist;
        varying float vSeed;
        void main() {
          float age = uTime - aLife.x;
          float t = age / aLife.y;
          if (age < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float drag = max(aParams.y, 0.001);
          vec3 p = aStart + aVel * (1.0 - exp(-drag * age)) / drag;
          p.y += 0.5 * aParams.z * age * age;
          float size = mix(aSize.x, aSize.y, sqrt(t));
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float c = cos(aParams.w), s = sin(aParams.w);
          mv.xy += mat2(c, s, -s, c) * position.xy * size;
          gl_Position = projectionMatrix * mv;
          vUv = uv;
          vSeed = fract(aParams.w * 1.37);
          vDist = -mv.z;
          float fade = (1.0 - smoothstep(0.55, 1.0, t)) * smoothstep(0.0, 0.04, t + 0.015);
          // Fade out particles that would otherwise fill the whole screen.
          fade *= smoothstep(1.0, 14.0, vDist);
          vColor = vec4(mix(aColor0, aColor1, smoothstep(0.0, 0.85, t)), aParams.x * fade);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec4 vColor;
        varying float vDist;
        varying float vSeed;
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float n = texture2D(uNoise, vUv * 0.45 + vSeed).a;
          // The second term guarantees nothing reaches the edge of the quad.
          float alpha = smoothstep(1.0, 0.15, r + (n - 0.5) * 0.75) * (1.0 - smoothstep(0.65, 1.0, r)) * vColor.a;
          if (alpha < 0.008) discard;
          float fd = vDist * uFogDensity;
          float fog = 1.0 - exp(-fd * fd);
          #ifdef ADDITIVE
            gl_FragColor = vec4(vColor.rgb, alpha * (1.0 - fog));
          #else
            gl_FragColor = vec4(mix(vColor.rgb * (0.8 + n * 0.4), uFogColor, fog), alpha);
          #endif
          ${OUTPUT_CHUNKS}
        }`,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 4 : 3;
  }

  emit(
    time: number, x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, size0: number, size1: number, c0: Color, c1: Color, alpha: number, drag: number, gravity: number,
  ) {
    const i = this.next;
    const [start, vel, lifeAttr, size, color0, color1, params] = this.attributes;
    start.setXYZ(i, x, y, z);
    vel.setXYZ(i, vx, vy, vz);
    lifeAttr.setXY(i, time, life);
    size.setXY(i, size0, size1);
    color0.setXYZ(i, c0.r, c0.g, c0.b);
    color1.setXYZ(i, c1.r, c1.g, c1.b);
    params.setXYZW(i, alpha, drag, gravity, Math.random() * Math.PI * 2);
    if (this.dirtyCount === 0) this.dirtyFrom = i;
    this.dirtyCount = Math.min(this.dirtyCount + 1, this.capacity);
    this.next = (i + 1) % this.capacity;
  }

  /** Upload only the slots written since the last frame. */
  flush() {
    if (!this.dirtyCount) return;
    for (const a of this.attributes) {
      a.clearUpdateRanges();
      if (this.dirtyCount < this.capacity) {
        const head = Math.min(this.dirtyCount, this.capacity - this.dirtyFrom);
        a.addUpdateRange(this.dirtyFrom * a.itemSize, head * a.itemSize);
        if (head < this.dirtyCount) a.addUpdateRange(0, (this.dirtyCount - head) * a.itemSize);
      }
      a.needsUpdate = true;
    }
    this.dirtyCount = 0;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const hdr = (r: number, g: number, b: number) => new Color(r, g, b);
const FLASH = hdr(5, 3.6, 2);
const FIRE_HOT = hdr(3.8, 1.55, 0.36);
const FIRE_COOL = hdr(0.7, 0.1, 0.02);
const SPARK = hdr(7, 4.5, 1.6);
const SMOKE_DARK = hdr(0.025, 0.025, 0.03);
const SMOKE_MID = hdr(0.13, 0.13, 0.14);
const TRAIL_A = hdr(0.72, 0.74, 0.76);
const TRAIL_B = hdr(0.34, 0.37, 0.41);
const WATER_A = hdr(0.85, 0.92, 0.96);
const WATER_B = hdr(0.45, 0.6, 0.68);
const EXHAUST = hdr(5, 2.6, 0.7);
const FLARE = hdr(10, 6.5, 3);
const VAPOR = hdr(0.85, 0.88, 0.92);

export class Vfx {
  readonly root = new Group();
  private readonly uniforms: SharedUniforms;
  private readonly glow: ParticleLayer;
  private readonly soft: ParticleLayer;
  private readonly ringGeometry = new RingGeometry(0.84, 1, 56);
  private readonly rings: { mesh: Mesh<RingGeometry, MeshBasicMaterial>; age: number; life: number; radius: number }[] = [];
  time = 0;

  constructor(noise: Texture) {
    this.uniforms = {
      uTime: { value: 0 },
      uNoise: { value: noise },
      uFogColor: { value: new Color(0xaecbe6) },
      uFogDensity: { value: 0.00005 },
    };
    this.soft = new ParticleLayer(5000, false, this.uniforms);
    this.glow = new ParticleLayer(3000, true, this.uniforms);
    this.root.add(this.soft.mesh, this.glow.mesh);
    this.ringGeometry.rotateX(-Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const material = new MeshBasicMaterial({ color: hdr(2.5, 2, 1.5), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
      const mesh = new Mesh(this.ringGeometry, material);
      mesh.visible = false;
      this.rings.push({ mesh, age: 1, life: 1, radius: 1 });
      this.root.add(mesh);
    }
  }

  setFog(color: Color, density: number) {
    this.uniforms.uFogColor.value.copy(color);
    this.uniforms.uFogDensity.value = density;
  }

  private burst(
    layer: ParticleLayer, p: Vector3, count: number, speed: number, up: number, life: [number, number],
    size0: number, size1: number, c0: Color, c1: Color, alpha: number, drag: number, gravity: number, spread = 0,
  ) {
    for (let i = 0; i < count; i++) {
      const u = rand(-1, 1);
      const a = rand(0, Math.PI * 2);
      const s = Math.sqrt(1 - u * u);
      const v = speed * rand(0.35, 1);
      layer.emit(
        this.time, p.x + rand(-spread, spread), p.y + rand(-spread, spread) * 0.4, p.z + rand(-spread, spread),
        Math.cos(a) * s * v, u * v + up, Math.sin(a) * s * v,
        rand(life[0], life[1]), size0 * rand(0.7, 1.2), size1 * rand(0.7, 1.2), c0, c1, alpha, drag, gravity,
      );
    }
  }

  explosion(p: Vector3, scale = 1) {
    this.burst(this.glow, p, 2, 0, 0, [0.12, 0.18], 9 * scale, 30 * scale, FLASH, FIRE_HOT, 1, 1, 0);
    this.burst(this.glow, p, 16, 24 * scale, 3, [0.45, 1.1], 4 * scale, 14 * scale, FIRE_HOT, FIRE_COOL, 0.95, 2.4, 3, 2 * scale);
    this.burst(this.glow, p, 18, 110 * scale, 8, [0.5, 1.3], 1.4 * scale, 0.4, SPARK, FIRE_COOL, 1, 1.2, -28);
    this.burst(this.soft, p, 14, 18 * scale, 4, [2, 4.2], 7 * scale, 26 * scale, SMOKE_DARK, SMOKE_MID, 0.8, 1.3, 2.2, 4 * scale);
    if (scale >= 1.6) this.shockwave(p, 42 * scale);
  }

  shockwave(p: Vector3, radius: number) {
    const ring = this.rings.find((r) => r.age >= r.life) ?? this.rings[0];
    ring.age = 0;
    ring.life = 0.8;
    ring.radius = radius;
    ring.mesh.position.copy(p);
    ring.mesh.visible = true;
  }

  splash(p: Vector3, scale = 1) {
    this.burst(this.soft, p, Math.ceil(10 * scale), 7 * scale, 26 * scale, [0.9, 1.8], 2.5 * scale, 9 * scale, WATER_A, WATER_B, 0.75, 0.9, -26, scale * 2);
  }

  spark(p: Vector3) {
    this.burst(this.glow, p, 3, 30, 0, [0.12, 0.35], 1.6, 0.3, SPARK, FIRE_COOL, 1, 2, -10);
  }

  flak(p: Vector3) {
    this.burst(this.glow, p, 1, 0, 0, [0.07, 0.1], 3, 6, FIRE_HOT, FIRE_COOL, 0.8, 1, 0);
    this.burst(this.soft, p, 2, 5, 0, [0.9, 1.6], 3, 9, SMOKE_DARK, SMOKE_MID, 0.6, 2, 0.5);
  }

  /** One puff of missile smoke. */
  trail(p: Vector3, size = 1) {
    this.soft.emit(this.time, p.x, p.y, p.z, rand(-1.5, 1.5), rand(-0.5, 1.5), rand(-1.5, 1.5), rand(1.1, 1.8), 1.6 * size, 8 * size, TRAIL_A, TRAIL_B, 0.5, 1, 0.4);
  }

  exhaust(p: Vector3, size = 1) {
    this.glow.emit(this.time, p.x, p.y, p.z, 0, 0, 0, 0.07, 3.4 * size, 1.5 * size, EXHAUST, FIRE_COOL, 0.95, 1, 0);
  }

  contrail(p: Vector3, alpha: number) {
    this.soft.emit(this.time, p.x, p.y, p.z, 0, 0, 0, 0.9, 0.9, 2.6, VAPOR, VAPOR, alpha, 1, 0);
  }

  flare(p: Vector3) {
    this.glow.emit(this.time, p.x, p.y, p.z, 0, 0, 0, 0.09, 7, 3, FLARE, FIRE_HOT, 1, 1, 0);
    this.soft.emit(this.time, p.x, p.y, p.z, rand(-2, 2), rand(0, 2), rand(-2, 2), 1.4, 1.2, 6, TRAIL_A, TRAIL_B, 0.4, 1, 0.5);
  }

  muzzle(p: Vector3, v: Vector3) {
    this.glow.emit(this.time, p.x, p.y, p.z, v.x, v.y, v.z, 0.05, 2.6, 1.2, FLASH, FIRE_HOT, 0.8, 0.001, 0);
  }

  /** Damage smoke, optionally with a flame at its root. */
  smoke(p: Vector3, scale = 1, fire = false) {
    this.soft.emit(
      this.time, p.x + rand(-1, 1) * scale, p.y, p.z + rand(-1, 1) * scale, rand(-2, 2), rand(3, 9) * Math.min(scale, 2), rand(-2, 2),
      rand(2.2, 3.8) * Math.min(1.4, 0.5 + scale * 0.3), 3 * scale, 15 * scale, SMOKE_DARK, SMOKE_MID, 0.72, 0.5, 1,
    );
    if (fire) this.glow.emit(this.time, p.x, p.y, p.z, rand(-1, 1), rand(1, 5), rand(-1, 1), rand(0.25, 0.55), 4 * scale, 1.5 * scale, FIRE_HOT, FIRE_COOL, 0.8, 1, 2);
  }

  update(dt: number) {
    this.time += dt;
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) {
        r.mesh.visible = false;
        continue;
      }
      r.mesh.scale.setScalar(2 + r.radius * (1 - (1 - t) * (1 - t)));
      r.mesh.material.opacity = (1 - t) * 0.7;
    }
  }

  sync(lead: number) {
    this.uniforms.uTime.value = this.time + lead;
    this.glow.flush();
    this.soft.flush();
  }

  dispose() {
    this.glow.dispose();
    this.soft.dispose();
    this.ringGeometry.dispose();
    this.rings.forEach((r) => r.mesh.material.dispose());
    this.root.removeFromParent();
  }
}
