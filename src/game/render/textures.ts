import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from "three";
import { mulberry32 } from "../core/math";

let cached: DataTexture | null = null;

/**
 * One tileable texture shared by the ocean, clouds, wakes and particles:
 * RG = wave slope, B = normal up component, A = fractal noise.
 */
export function noiseTexture(): DataTexture {
  if (cached) return cached;
  const N = 256;
  const rng = mulberry32(1337);

  // Integer wave vectors guarantee the heightfield tiles seamlessly.
  const waves = Array.from({ length: 34 }, () => {
    let kx = 0;
    let ky = 0;
    while (kx === 0 && ky === 0) {
      kx = Math.floor(rng() * 17) - 8;
      ky = Math.floor(rng() * 17) - 8;
    }
    return { kx, ky, a: 1 / Math.pow(Math.hypot(kx, ky), 1.7), p: rng() * Math.PI * 2 };
  });

  const height = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let h = 0;
      for (const w of waves) h += w.a * Math.sin(((w.kx * x + w.ky * y) / N) * Math.PI * 2 + w.p);
      height[y * N + x] = h;
    }
  }

  const dx = new Float32Array(N * N);
  const dy = new Float32Array(N * N);
  let sumSq = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      dx[i] = height[y * N + ((x + 1) % N)] - height[y * N + ((x + N - 1) % N)];
      dy[i] = height[((y + 1) % N) * N + x] - height[((y + N - 1) % N) * N + x];
      sumSq += dx[i] * dx[i] + dy[i] * dy[i];
    }
  }
  const scale = 0.36 / Math.sqrt(sumSq / (N * N));

  // Periodic value-noise fBm for clouds and foam.
  const fbm = new Float32Array(N * N);
  const octaves = [
    [4, 0.5],
    [8, 0.27],
    [16, 0.15],
    [32, 0.09],
    [64, 0.05],
  ];
  for (const [period, amp] of octaves) {
    const lattice = Float32Array.from({ length: period * period }, () => rng());
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = (x / N) * period;
        const v = (y / N) * period;
        const x0 = Math.floor(u);
        const y0 = Math.floor(v);
        const fx = u - x0;
        const fy = v - y0;
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const at = (i: number, j: number) => lattice[((j % period) * period) + (i % period)];
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
        fbm[y * N + x] += (a + (b - a) * sy) * amp;
      }
    }
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of fbm) {
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const nx = -dx[i] * scale;
    const ny = -dy[i] * scale;
    const len = Math.hypot(nx, ny, 1);
    data[i * 4] = Math.round((nx / len) * 127.5 + 127.5);
    data[i * 4 + 1] = Math.round((ny / len) * 127.5 + 127.5);
    data[i * 4 + 2] = Math.round((1 / len) * 127.5 + 127.5);
    data[i * 4 + 3] = Math.round(((fbm[i] - min) / (max - min)) * 255);
  }

  const texture = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  cached = texture;
  return texture;
}
