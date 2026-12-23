import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, type Camera, type Scene } from "three";
import type { Environment } from "./Environment";
import { OUTPUT_CHUNKS, SKY_COMMON } from "./shaders";

/** [dirX, dirZ, wavelength, amplitude] - mirrored in GLSL and in waveHeight(). */
const WAVES = [
  [0.96, 0.29, 210, 0.7],
  [0.37, 0.93, 126, 0.42],
  [-0.6, 0.8, 71, 0.24],
  [0.87, -0.49, 39, 0.11],
];

export function waveHeight(x: number, z: number, t: number) {
  let h = 0;
  for (const [dx, dz, length, amp] of WAVES) {
    const k = (Math.PI * 2) / length;
    const s = Math.sin(k * (dx * x + dz * z) - Math.sqrt(9.81 * k) * t);
    h += amp * (s + 0.25 * s * s - 0.125);
  }
  return h;
}

const glsl = (n: number) => n.toFixed(5);

const WAVE_GLSL = /* glsl */ `
uniform float uTime;
vec3 waveSample(vec2 p) {
  float h = 0.0;
  vec2 slope = vec2(0.0);
  float k, ph, s, c;
  ${WAVES.map(([dx, dz, length, amp]) => {
    const k = (Math.PI * 2) / length;
    return `
  k = ${glsl(k)};
  ph = k * dot(vec2(${glsl(dx)}, ${glsl(dz)}), p) - ${glsl(Math.sqrt(9.81 * k))} * uTime;
  s = sin(ph); c = cos(ph);
  h += ${glsl(amp)} * (s + 0.25 * s * s - 0.125);
  slope += vec2(${glsl(dx)}, ${glsl(dz)}) * (${glsl(amp)} * k * (c + 0.5 * s * c));`;
  }).join("")}
  return vec3(h, slope);
}
`;

/** Disc with dense rings under the camera and sparse rings out to the horizon. */
function radialGrid(segments: number) {
  const radii: number[] = [];
  let r = 6;
  while (r < 48000) {
    radii.push(r);
    r += Math.max(7, r * 0.065);
  }
  const positions = new Float32Array((radii.length * segments + 1) * 3);
  radii.forEach((radius, i) => {
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const o = (1 + i * segments + j) * 3;
      positions[o] = Math.cos(a) * radius;
      positions[o + 2] = Math.sin(a) * radius;
    }
  });
  const indices: number[] = [];
  const at = (i: number, j: number) => 1 + i * segments + (j % segments);
  for (let j = 0; j < segments; j++) indices.push(0, at(0, j + 1), at(0, j));
  for (let i = 0; i < radii.length - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = at(i, j);
      const b = at(i, j + 1);
      const c = at(i + 1, j);
      const d = at(i + 1, j + 1);
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

export class Ocean {
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(scene: Scene, env: Environment) {
    const material = new ShaderMaterial({
      uniforms: env.uniforms,
      vertexShader: /* glsl */ `
        ${WAVE_GLSL}
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float att = 1.0 - smoothstep(500.0, 2400.0, length(wp.xz - cameraPosition.xz));
          wp.y += waveSample(wp.xz).x * att;
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        ${SKY_COMMON}
        ${WAVE_GLSL}
        uniform sampler2D uNoise;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform float uFogDensity;
        uniform float uSunStrength;
        uniform float uCloudCover;
        uniform vec3 uCloudLit;
        varying vec3 vWorld;

        void main() {
          vec3 toCam = cameraPosition - vWorld;
          float dist = length(toCam);
          vec3 V = toCam / dist;

          float att = 1.0 - smoothstep(900.0, 4200.0, length(toCam.xz));
          vec3 wave = waveSample(vWorld.xz);
          vec2 slope = -wave.yz * att;

          vec3 n1 = texture2D(uNoise, vWorld.xz / 57.0 + uTime * vec2(0.021, 0.016)).xyz * 2.0 - 1.0;
          vec3 n2 = texture2D(uNoise, vWorld.zx / 233.0 - uTime * vec2(0.006, 0.008)).xyz * 2.0 - 1.0;
          vec3 n3 = texture2D(uNoise, vWorld.xz / 1490.0 + uTime * vec2(0.0011, -0.0009)).xyz * 2.0 - 1.0;
          float detail = mix(1.0, 0.45, smoothstep(300.0, 6000.0, dist));
          slope += (n1.xy * 0.34 + n2.yx * 0.3) * detail + n3.xy * 0.12;
          vec3 N = normalize(vec3(slope.x, 1.0, slope.y));

          float ndv = max(dot(N, V), 0.0);
          float fresnel = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
          vec3 R = reflect(-V, N);
          R.y = abs(R.y);
          vec3 refl = skyBase(R);
          // Cheap cloud reflection so the sea picks up the sky's patchiness.
          vec2 cuv = R.xz / (R.y + 0.11) * 0.16 + uTime * vec2(0.0011, 0.0004);
          float cloud = smoothstep(1.0 - uCloudCover, 1.2 - uCloudCover, texture2D(uNoise, cuv).a);
          refl = mix(refl, uCloudLit * 0.8, cloud * 0.45 * smoothstep(0.02, 0.25, R.y));

          float crestMix = clamp(wave.x * 0.35 + 0.3, 0.0, 1.0);
          vec3 body = mix(uDeep, uShallow, crestMix * (0.35 + 0.65 * ndv));
          body += uShallow * max(dot(N, uSunDir), 0.0) * 0.22 * uSunStrength;
          // Slicks and wind patches break up the large-scale repetition.
          body *= 0.82 + texture2D(uNoise, vWorld.xz / 3100.0).a * 0.36;
          vec3 col = mix(body, refl * 0.92, fresnel);

          float rs = max(dot(R, uSunDir), 0.0);
          col += uSunColor * (pow(rs, 420.0) * 7.0 + pow(rs, 60.0) * 0.22) * uSunStrength;

          float near = 1.0 - smoothstep(250.0, 2200.0, dist);
          if (near > 0.0) {
            float crest = smoothstep(0.62, 1.2, wave.x + (texture2D(uNoise, vWorld.xz / 93.0).a - 0.5) * 1.3);
            float speckle = smoothstep(0.55, 0.85, texture2D(uNoise, vWorld.xz / 17.0 + uTime * 0.01).a);
            vec3 foam = uSunColor * 0.55 * uSunStrength + uHorizon * 0.45;
            col = mix(col, foam, crest * speckle * near * 0.85);
          }

          float fd = dist * uFogDensity;
          float fog = 1.0 - exp(-fd * fd);
          col = mix(col, skyBase(normalize(vec3(-V.x, 0.0, -V.z))), fog);
          gl_FragColor = vec4(col, 1.0);
          ${OUTPUT_CHUNKS}
        }`,
    });
    this.mesh = new Mesh(radialGrid(144), material);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  update(camera: Camera) {
    this.mesh.position.set(camera.position.x, 0, camera.position.z);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}
