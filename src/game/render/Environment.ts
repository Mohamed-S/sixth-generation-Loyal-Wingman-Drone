import {
  BackSide,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Camera,
  type Texture,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { DEG } from "../core/math";
import type { TimeOfDay } from "../types";
import { OUTPUT_CHUNKS, SKY_COMMON } from "./shaders";

interface Preset {
  zenith: number;
  horizon: number;
  sun: number;
  elevation: number;
  azimuth: number;
  sunIntensity: number;
  glow: number;
  disc: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fog: number;
  exposure: number;
  cloud: number;
  cloudLit: number;
  cloudShade: number;
  stars: number;
  deep: number;
  shallow: number;
}

export const PRESETS: Record<TimeOfDay, Preset> = {
  day: { zenith: 0x1f62b8, horizon: 0xaecbe6, sun: 0xfff0d2, elevation: 36, azimuth: 138, sunIntensity: 2.8, glow: 0.8, disc: 14, hemiSky: 0xbcd6ff, hemiGround: 0x27404f, hemiIntensity: 1.25, fog: 0.000052, exposure: 1.0, cloud: 0.44, cloudLit: 0xffffff, cloudShade: 0x93a9c2, stars: 0, deep: 0x04263f, shallow: 0x10606e },
  golden: { zenith: 0x2f5796, horizon: 0xeab083, sun: 0xffbd74, elevation: 13, azimuth: 248, sunIntensity: 2.8, glow: 1.0, disc: 14, hemiSky: 0xffd2a8, hemiGround: 0x2d2f42, hemiIntensity: 1.15, fog: 0.000058, exposure: 1.0, cloud: 0.5, cloudLit: 0xffd2a4, cloudShade: 0x7d6684, stars: 0, deep: 0x0b2138, shallow: 0x1d4f5a },
  dusk: { zenith: 0x1a2250, horizon: 0xc95f48, sun: 0xff8244, elevation: 6, azimuth: 292, sunIntensity: 2.3, glow: 1.1, disc: 12, hemiSky: 0x9a88c8, hemiGround: 0x2a1d2a, hemiIntensity: 1.25, fog: 0.000062, exposure: 1.1, cloud: 0.55, cloudLit: 0xf98d66, cloudShade: 0x392b52, stars: 0.06, deep: 0x0b152a, shallow: 0x203450 },
  night: { zenith: 0x040817, horizon: 0x172846, sun: 0xaec6ff, elevation: 30, azimuth: 205, sunIntensity: 1.1, glow: 0.35, disc: 3.5, hemiSky: 0x4a66a0, hemiGround: 0x080d18, hemiIntensity: 1.3, fog: 0.000058, exposure: 1.35, cloud: 0.32, cloudLit: 0x26365c, cloudShade: 0x0a0f20, stars: 1, deep: 0x020a15, shallow: 0x081d32 },
};

export class Environment {
  /** Uniform objects are shared with the ocean material, so one update drives both. */
  readonly uniforms = {
    uZenith: { value: new Color() },
    uHorizon: { value: new Color() },
    uSunColor: { value: new Color() },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uGlow: { value: 1 },
    uTime: { value: 0 },
    uCloudCover: { value: 0.4 },
    uCloudLit: { value: new Color() },
    uCloudShade: { value: new Color() },
    uStars: { value: 0 },
    uDisc: { value: 10 },
    uNoise: { value: null as Texture | null },
    uDeep: { value: new Color() },
    uShallow: { value: new Color() },
    uFogDensity: { value: 0.00005 },
    uSunStrength: { value: 1 },
  };

  private readonly sky: Mesh;
  private readonly sun = new DirectionalLight(0xffffff, 2);
  private readonly hemi = new HemisphereLight(0xffffff, 0x000000, 1);
  private readonly fog = new FogExp2(0xffffff, 0.00005);
  private envTarget: WebGLRenderTarget | null = null;
  time: TimeOfDay = "day";

  constructor(private readonly scene: Scene, noise: Texture, private readonly renderer?: WebGLRenderer) {
    this.uniforms.uNoise.value = noise;
    const material = new ShaderMaterial({
      uniforms: this.uniforms,
      side: BackSide,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position.z = gl_Position.w * 0.99999;
        }`,
      fragmentShader: /* glsl */ `
        ${SKY_COMMON}
        uniform float uTime;
        uniform float uCloudCover;
        uniform vec3 uCloudLit;
        uniform vec3 uCloudShade;
        uniform float uStars;
        uniform float uDisc;
        uniform sampler2D uNoise;
        varying vec3 vDir;

        float cloudDensity(vec2 uv) {
          return texture2D(uNoise, uv).a * 0.62
               + texture2D(uNoise, uv * 2.9 + 0.31).a * 0.27
               + texture2D(uNoise, uv * 8.3 + 0.57).a * 0.11;
        }

        void main() {
          vec3 d = normalize(vDir);
          vec3 col = skyBase(d);
          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * smoothstep(0.99955, 0.99978, s) * uDisc;

          if (uStars > 0.0 && d.y > 0.02) {
            vec3 cell = floor(d * 380.0);
            float h = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            col += vec3(0.75, 0.82, 1.0) * step(0.9968, h) * fract(h * 193.7) * uStars * smoothstep(0.02, 0.25, d.y) * 1.6;
          }

          if (d.y > 0.0) {
            vec2 uv = d.xz / (d.y + 0.11) * 0.16 + uTime * vec2(0.0011, 0.0004);
            float n = cloudDensity(uv);
            float edge = 1.0 - uCloudCover;
            float cover = smoothstep(edge - 0.04, edge + 0.2, n);
            float towardSun = cloudDensity(uv + uSunDir.xz * 0.025);
            float lit = clamp(0.65 + (n - towardSun) * 3.5, 0.0, 1.0);
            vec3 cloud = mix(uCloudShade, uCloudLit, lit);
            cloud += uSunColor * pow(s, 9.0) * 0.55 * uGlow * (1.0 - cover * 0.6);
            col = mix(col, cloud, cover * smoothstep(0.012, 0.16, d.y) * 0.94);
          }
          gl_FragColor = vec4(col, 1.0);
          ${OUTPUT_CHUNKS}
        }`,
    });
    this.sky = new Mesh(new SphereGeometry(1000, 48, 24), material);
    this.sky.renderOrder = -100;
    this.sky.frustumCulled = false;
    this.sun.target.position.set(0, 0, 0);
    scene.add(this.sky, this.sun, this.hemi);
    scene.fog = this.fog;
    this.apply("day");
  }

  apply(time: TimeOfDay) {
    const p = PRESETS[time];
    const u = this.uniforms;
    this.time = time;
    u.uZenith.value.setHex(p.zenith);
    u.uHorizon.value.setHex(p.horizon);
    u.uSunColor.value.setHex(p.sun);
    const el = p.elevation * DEG;
    const az = p.azimuth * DEG;
    u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    u.uGlow.value = p.glow;
    u.uDisc.value = p.disc;
    u.uCloudCover.value = p.cloud;
    u.uCloudLit.value.setHex(p.cloudLit);
    u.uCloudShade.value.setHex(p.cloudShade);
    u.uStars.value = p.stars;
    u.uDeep.value.setHex(p.deep);
    u.uShallow.value.setHex(p.shallow);
    u.uFogDensity.value = p.fog;
    u.uSunStrength.value = p.sunIntensity / 2.8;

    this.sun.color.setHex(p.sun);
    this.sun.intensity = p.sunIntensity;
    this.sun.position.copy(u.uSunDir.value).multiplyScalar(1000);
    this.hemi.color.setHex(p.hemiSky);
    this.hemi.groundColor.setHex(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    this.fog.color.setHex(p.horizon);
    this.fog.density = p.fog;

    if (this.renderer) {
      this.renderer.toneMappingExposure = p.exposure;
      this.updateReflections();
    }
  }

  /** Bake the sky into an environment map so PBR metals reflect it. */
  private updateReflections() {
    if (!this.renderer) return;
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    const disc = this.uniforms.uDisc.value;
    this.uniforms.uDisc.value = 2;
    envScene.add(new Mesh(this.sky.geometry, this.sky.material));
    this.envTarget?.dispose();
    this.envTarget = pmrem.fromScene(envScene, 0, 1, 2000);
    this.uniforms.uDisc.value = disc;
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();
  }

  /** Smoothly transition sky, fog, and lighting from golden hour to blood-orange dusk (0..1). */
  setSunsetBlend(t: number) {
    const a = PRESETS.golden;
    const b = PRESETS.dusk;
    const u = this.uniforms;
    const mixHex = (h1: number, h2: number, target: Color) => {
      const r1 = (h1 >> 16) & 255;
      const g1 = (h1 >> 8) & 255;
      const b1 = h1 & 255;
      const r2 = (h2 >> 16) & 255;
      const g2 = (h2 >> 8) & 255;
      const b2 = h2 & 255;
      target.setRGB((r1 + (r2 - r1) * t) / 255, (g1 + (g2 - g1) * t) / 255, (b1 + (b2 - b1) * t) / 255);
    };
    mixHex(a.zenith, b.zenith, u.uZenith.value);
    mixHex(a.horizon, b.horizon, u.uHorizon.value);
    mixHex(a.sun, b.sun, u.uSunColor.value);
    mixHex(a.cloudLit, b.cloudLit, u.uCloudLit.value);
    mixHex(a.cloudShade, b.cloudShade, u.uCloudShade.value);
    mixHex(a.deep, b.deep, u.uDeep.value);
    mixHex(a.shallow, b.shallow, u.uShallow.value);
    const el = (a.elevation + (b.elevation - a.elevation) * t) * DEG;
    const az = (a.azimuth + (b.azimuth - a.azimuth) * t) * DEG;
    u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    u.uStars.value = a.stars + (b.stars - a.stars) * t;
    this.sun.color.copy(u.uSunColor.value);
    this.sun.intensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
    this.sun.position.copy(u.uSunDir.value).multiplyScalar(1000);
    this.fog.color.copy(u.uHorizon.value);
  }

  update(camera: Camera, time: number) {
    this.sky.position.copy(camera.position);
    this.uniforms.uTime.value = time;
  }

  dispose() {
    this.envTarget?.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as ShaderMaterial).dispose();
    this.sun.dispose();
    this.hemi.dispose();
  }
}
