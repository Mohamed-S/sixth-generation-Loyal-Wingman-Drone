import { TextureLoader } from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type AssetEntry =
  | { id: string; type: "procedural"; build: () => unknown }
  | { id: string; type: "gltf"; url: string }
  | { id: string; type: "texture"; url: string };

interface Disposable {
  dispose(): void;
}

/**
 * Manifest-driven loader. Current content is procedural; swapping a model for a
 * GLB only requires changing its manifest entry.
 *
 * Draco and KTX2 decoders are attached through `configureGltf` rather than
 * imported here: they add ~2.6 MB to the single-file build and nothing uses
 * them until compressed art arrives (see docs/SYSTEMS.md).
 */
export class AssetManager {
  private cache = new Map<string, unknown>();
  private disposed = false;

  constructor(private readonly configureGltf?: (loader: GLTFLoader) => void) {}

  async load(manifest: AssetEntry[], onProgress?: (fraction: number, id: string) => void) {
    for (let i = 0; i < manifest.length; i++) {
      const entry = manifest[i];
      onProgress?.(i / manifest.length, entry.id);
      // Yield so the loading screen can repaint between heavy items.
      await new Promise((resolve) => setTimeout(resolve, 16));
      if (this.disposed) return;
      if (!this.cache.has(entry.id)) this.cache.set(entry.id, await this.loadOne(entry));
    }
    onProgress?.(1, "ready");
  }

  get<T>(id: string): T {
    if (!this.cache.has(id)) throw new Error(`Asset not loaded: ${id}`);
    return this.cache.get(id) as T;
  }

  private async loadOne(entry: AssetEntry): Promise<unknown> {
    if (entry.type === "procedural") return entry.build();
    if (entry.type === "texture") return new TextureLoader().loadAsync(entry.url);
    return (await this.gltfLoader()).loadAsync(entry.url);
  }

  private async gltfLoader() {
    const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
    const loader = new GLTFLoader();
    this.configureGltf?.(loader);
    return loader;
  }

  dispose() {
    this.disposed = true;
    for (const item of this.cache.values()) {
      const d = item as Partial<Disposable> | null;
      d?.dispose?.();
    }
    this.cache.clear();
  }
}
