import { HalfFloatType, Vector2, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uDamage: { value: 0 },
    uSpeed: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uDamage;
    uniform float uSpeed;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - 0.5;
      float r = length(d);
      vec4 c = texture2D(tDiffuse, vUv);
      // Radial blur toward the edges while the afterburner is lit.
      if (uSpeed > 0.01 && r > 0.22) {
        vec2 stepUv = d * uSpeed * 0.018 * smoothstep(0.22, 0.7, r);
        c += texture2D(tDiffuse, vUv - stepUv);
        c += texture2D(tDiffuse, vUv - stepUv * 2.0);
        c += texture2D(tDiffuse, vUv - stepUv * 3.0);
        c *= 0.25;
      }
      float vignette = smoothstep(0.92, 0.3, r);
      c.rgb *= mix(0.72, 1.0, vignette);
      c.rgb = mix(c.rgb, vec3(0.45, 0.0, 0.0), (1.0 - vignette) * uDamage);
      gl_FragColor = c;
    }`,
};

/** Bloom, vignette/damage/speed blur, then tone mapping. */
export class PostFX {
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade = new ShaderPass(GradeShader);
  private readonly output = new OutputPass();

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.5, 0.45, 1.05);
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.grade);
    this.composer.addPass(this.output);
  }

  setSize(width: number, height: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  setBloom(strength: number, radius: number, threshold: number) {
    this.bloom.strength = strength;
    this.bloom.radius = radius;
    this.bloom.threshold = threshold;
  }

  render(damage: number, speed: number) {
    this.grade.uniforms.uDamage.value = damage;
    this.grade.uniforms.uSpeed.value = speed;
    this.composer.render();
  }

  dispose() {
    this.bloom.dispose();
    this.grade.dispose();
    this.output.dispose();
    this.composer.dispose();
  }
}
