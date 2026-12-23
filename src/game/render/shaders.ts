/** Sky radiance shared by the sky dome and the ocean reflection / fog so the horizon is seamless. */
export const SKY_COMMON = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uGlow;

vec3 skyBase(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  float s = max(dot(d, uSunDir), 0.0);
  float nearHorizon = 1.0 - smoothstep(0.0, 0.35, h);
  col += uSunColor * uGlow * (pow(s, 6.0) * 0.16 * (0.35 + nearHorizon) + pow(s, 56.0) * 0.32);
  return col;
}
`;

export const OUTPUT_CHUNKS = /* glsl */ `
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;
