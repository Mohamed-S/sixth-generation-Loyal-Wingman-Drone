import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Mesh,
  ShaderMaterial,
  type Texture,
  type Vector3,
} from "three";
import { OUTPUT_CHUNKS } from "./shaders";

const MAX = 64;

export function createWakeMaterial(noise: Texture) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: {
      uNoise: { value: noise },
      uColor: { value: new Color(0xd5e4ea) },
      uFogColor: { value: new Color(0xb7d3e8) },
      uFogDensity: { value: 0.00005 },
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying float vAlpha;
      varying vec2 vUv;
      varying float vDist;
      void main() {
        vAlpha = aAlpha;
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform vec3 uColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vAlpha;
      varying vec2 vUv;
      varying float vDist;
      void main() {
        float a = texture2D(uNoise, vec2(vUv.x * 0.45, vUv.y * 0.35)).a;
        float b = texture2D(uNoise, vec2(vUv.x * 1.7 + 0.3, vUv.y * 1.3)).a;
        float side = abs(vUv.x);
        float edge = 1.0 - smoothstep(0.6, 1.0, side);
        float arms = smoothstep(0.45, 0.8, side) * edge;
        float pattern = smoothstep(0.42, 0.82, a * 0.55 + b * 0.55 + arms * 0.3);
        float alpha = vAlpha * edge * pattern;
        if (alpha < 0.01) discard;
        float fd = vDist * uFogDensity;
        vec3 col = mix(uColor, uFogColor, 1.0 - exp(-fd * fd));
        gl_FragColor = vec4(col, alpha * 0.85);
        ${OUTPUT_CHUNKS}
      }`,
  });
}

/** Foam ribbon that follows the path a ship has actually sailed. */
export class Wake {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly positions = new Float32Array(MAX * 3 * 3);
  private readonly uvs = new Float32Array(MAX * 3 * 2);
  private readonly alphas = new Float32Array(MAX * 3);
  private points: { x: number; z: number; rx: number; rz: number; born: number }[] = [];
  private timer = 0;

  constructor(material: ShaderMaterial, private readonly beam: number) {
    const index: number[] = [];
    for (let i = 0; i < MAX - 1; i++) {
      for (let k = 0; k < 2; k++) {
        const a = i * 3 + k;
        index.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
    }
    this.geometry.setIndex(index);
    this.geometry.setAttribute("position", new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage));
    this.geometry.setAttribute("uv", new BufferAttribute(this.uvs, 2).setUsage(DynamicDrawUsage));
    this.geometry.setAttribute("aAlpha", new BufferAttribute(this.alphas, 1).setUsage(DynamicDrawUsage));
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  update(dt: number, time: number, stern: Vector3, right: Vector3, speed: number) {
    const head = { x: stern.x, z: stern.z, rx: right.x, rz: right.z, born: time };
    this.timer -= dt;
    if (this.timer <= 0 || this.points.length === 0) {
      this.timer = 0.7;
      this.points.unshift(head);
      if (this.points.length > MAX) this.points.pop();
    } else {
      this.points[0] = head;
    }
    const strength = Math.min(1, speed / 10);
    for (let i = 0; i < MAX; i++) {
      const p = this.points[Math.min(i, this.points.length - 1)];
      const age = i / (MAX - 1);
      const half = this.beam * (0.55 + age * 2.6);
      const alpha = i >= this.points.length ? 0 : Math.pow(1 - age, 1.4) * strength;
      for (let k = 0; k < 3; k++) {
        const s = k - 1;
        const o = i * 3 + k;
        this.positions[o * 3] = p.x + p.rx * half * s;
        this.positions[o * 3 + 1] = 1.5;
        this.positions[o * 3 + 2] = p.z + p.rz * half * s;
        this.uvs[o * 2] = s;
        this.uvs[o * 2 + 1] = p.born * 0.11;
        this.alphas[o] = alpha;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.uv.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.mesh.removeFromParent();
  }
}
