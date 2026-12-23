import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Points,
  SRGBColorSpace,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
} from "three";
import { SHIPS } from "../../config";
import type { ShipClassConfig, ShipClassId } from "../../types";
import { OUTPUT_CHUNKS } from "../shaders";
import type { AircraftFactory } from "./aircraft";
import { TriBuilder, box, cylinder, dome, merge, paint, taper, type V3 } from "./geo";

export interface ShipModel {
  group: Group;
  radar: Mesh;
  lights: Points;
}

const GREY = 0x8d979f;
const SUP = 0x9da7af;
const SUP2 = 0x848e96;
const DARK = 0x2b3238;
const DECK = 0x4a5157;
const DECK_SIDE = 0x6b747c;
const GLASS = 0x10202c;
const PANEL = 0x555f68;
const WHITE = 0xdde2e4;

function hull(length: number, beam: number, deckY: number, keelY: number, deckColor: number) {
  const stations = [[0, 0.02], [0.05, 0.36], [0.13, 0.7], [0.27, 0.96], [0.5, 1], [0.78, 1], [0.92, 0.94], [1, 0.86]];
  const sections = stations.map(([t, w]) => ({ z: -length / 2 + t * length, w: (beam / 2) * w }));
  const b = new TriBuilder();
  for (let i = 0; i < sections.length - 1; i++) {
    const p = sections[i];
    const q = sections[i + 1];
    for (const s of [1, -1]) {
      b.quad([s * p.w, deckY, p.z], [s * q.w, deckY, q.z], [s * q.w * 0.84, 1.7, q.z], [s * p.w * 0.84, 1.7, p.z], GREY, [s, 0, 0]);
      b.quad([s * p.w * 0.84, 1.7, p.z], [s * q.w * 0.84, 1.7, q.z], [s * q.w * 0.8, -0.4, q.z], [s * p.w * 0.8, -0.4, p.z], 0x1d2327, [s, 0, 0]);
      b.quad([s * p.w * 0.8, -0.4, p.z], [s * q.w * 0.8, -0.4, q.z], [0, keelY, q.z], [0, keelY, p.z], 0x4d201d, [s, -0.4, 0]);
    }
    b.quad([-p.w, deckY, p.z], [p.w, deckY, p.z], [q.w, deckY, q.z], [-q.w, deckY, q.z], deckColor, [0, 1, 0]);
  }
  const s = sections[sections.length - 1];
  const stern: V3[] = [[-s.w, deckY, s.z], [s.w, deckY, s.z], [s.w * 0.8, -0.4, s.z], [-s.w * 0.8, -0.4, s.z]];
  b.quad(stern[0], stern[1], stern[2], stern[3], GREY, [0, 0, 1]);
  b.tri(stern[3], stern[2], [0, keelY, s.z], 0x4d201d, [0, 0, 1]);
  return b.build();
}

const zonePos = (cfg: ShipClassConfig, id: string) => cfg.zones.find((z) => z.id === id)!.pos;

/** Destroyer and frigate share a layout; weapon positions come from the ship config. */
function escortParts(cfg: ShipClassConfig, s: number) {
  const { length, beam, deck } = cfg;
  const vls = zonePos(cfg, "vls");
  const radar = zonePos(cfg, "radar");
  const ciws = zonePos(cfg, "ciws");
  const supZ = -length * 0.08;
  const gunZ = -length * 0.36;
  const parts: BufferGeometry[] = [hull(length, beam, deck, -5, DECK)];

  const barrel = new CylinderGeometry(0.4, 0.5, 9 * s, 8);
  barrel.rotateX(Math.PI / 2);
  barrel.translate(0, deck + 1.8 * s, gunZ - 7 * s);
  parts.push(taper(6.4 * s, 4.2 * s, 2.8 * s, 7.5 * s, 5 * s, 0, deck + 1.4 * s, gunZ, SUP), paint(barrel, DARK));

  parts.push(box(beam * 0.56, vls[1] - deck, 14 * s, 0, deck + (vls[1] - deck) / 2, vls[2], DARK));
  for (let row = 0; row < 4; row++) {
    for (let col = -1; col <= 1; col++) {
      parts.push(box(2 * s, 0.3, 2.4 * s, col * beam * 0.17, vls[1] + 0.15, vls[2] + (row - 1.5) * 3.2 * s, 0x66707a));
    }
  }

  parts.push(
    taper(beam * 0.76, beam * 0.6, 8 * s, 30 * s, 26 * s, 0, deck + 4 * s, supZ, SUP),
    taper(beam * 0.66, beam * 0.56, 4 * s, 13 * s, 11 * s, 0, deck + 10 * s, supZ - 7 * s, SUP),
    box(beam * 0.62, 0.9 * s, 12 * s, 0, deck + 10.7 * s, supZ - 7 * s, GLASS),
    box(0.4, 4 * s, 4.5 * s, -beam * 0.34, deck + 5 * s, supZ - 6 * s, PANEL),
    box(0.4, 4 * s, 4.5 * s, beam * 0.34, deck + 5 * s, supZ - 6 * s, PANEL),
  );

  const mastBase = deck + 8 * s;
  const mastHeight = radar[1] - mastBase;
  parts.push(
    taper(5 * s, 1.4 * s, mastHeight, 5 * s, 1.4 * s, 0, mastBase + mastHeight / 2, radar[2], SUP2),
    box(11 * s, 0.35, 0.35, 0, radar[1] - 4 * s, radar[2], DARK),
    box(7 * s, 0.3, 0.3, 0, radar[1] - 8 * s, radar[2], DARK),
    dome(1.7 * s, 0, deck + 12 * s, supZ + 6 * s, WHITE),
    taper(7 * s, 5 * s, 8 * s, 9 * s, 6.5 * s, 0, deck + 8 * s, length * 0.045, 0x59626a),
    box(4 * s, 0.6, 5 * s, 0, deck + 12.3 * s, length * 0.045, DARK),
    taper(beam * 0.62, beam * 0.52, 6 * s, 22 * s, 20 * s, 0, deck + 3 * s, length * 0.135, SUP),
  );

  const roof = deck + 6 * s;
  parts.push(
    cylinder(1.5 * s, 2 * s, ciws[1] - roof, 0, (ciws[1] + roof) / 2, ciws[2], SUP2),
    dome(1.6 * s, 0, ciws[1], ciws[2], WHITE),
    box(0.5, 0.5, 3.5 * s, 0, ciws[1] - 0.3, ciws[2] - 2 * s, DARK),
  );

  const padZ = length * 0.36;
  parts.push(
    box(beam * 0.74, 0.2, 24 * s, 0, deck + 0.1, padZ, 0x343a40),
    box(0.5, 0.1, 9 * s, -3 * s, deck + 0.25, padZ, 0xd8d8d0),
    box(0.5, 0.1, 9 * s, 3 * s, deck + 0.25, padZ, 0xd8d8d0),
    box(6 * s, 0.1, 0.5, 0, deck + 0.25, padZ, 0xd8d8d0),
  );
  for (const side of [-1, 1]) {
    parts.push(box(1.8 * s, 1.6 * s, 7 * s, side * beam * 0.4, deck + 1 * s, length * 0.045, 0xb9502f));
    parts.push(box(0.15, 1.1, length * 0.52, side * beam * 0.485, deck + 0.6, length * 0.1, SUP2));
  }
  return parts;
}

const DECK_OUTLINE: [number, number][] = [
  [-13, -158], [17, -158], [31, -122], [35, -45], [40, 8], [40, 72], [33, 150], [-30, 153], [-39, 104], [-40, 18], [-43, -42], [-22, -92], [-18, -122],
];

function deckShape() {
  const shape = new Shape();
  DECK_OUTLINE.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
  return shape;
}

function carrierParts(aircraft: AircraftFactory) {
  const cfg = SHIPS.carrier;
  const slab = new ExtrudeGeometry(deckShape(), { depth: 2.2, bevelEnabled: false });
  slab.rotateX(-Math.PI / 2);
  slab.translate(0, 20, 0);
  const parts: BufferGeometry[] = [hull(cfg.length, cfg.beam, 20, -9, DECK_SIDE), paint(slab, DECK_SIDE)];

  parts.push(
    taper(11, 10, 16, 34, 30, 29, 30.2, 10, SUP),
    box(11.2, 1.1, 31.6, 29, 35, 10, GLASS),
    taper(10, 9, 8, 22, 20, 29, 42.2, 8, SUP),
    box(10.2, 1, 21, 29, 43.6, 8, GLASS),
    taper(6, 4.4, 9, 10, 8, 29, 50.7, 17, 0x59626a),
    cylinder(0.5, 1.3, 18, 29, 55, 3, SUP2),
    box(12, 0.4, 0.4, 29, 58, 3, DARK),
    box(8, 0.35, 0.35, 29, 61.5, 3, DARK),
    dome(2.6, 29, 46.2, -1, WHITE),
    box(0.5, 4.6, 5, 23.7, 41.5, 1, PANEL),
    box(5, 4.6, 0.5, 29, 41.5, -3.2, PANEL),
  );

  for (const id of ["ciws1", "ciws2"]) {
    const [x, y, z] = zonePos(cfg, id);
    parts.push(cylinder(1.8, 2.3, y - 22.2, x, (y + 22.2) / 2, z, SUP2), dome(2, x, y, z, WHITE), box(0.6, 0.6, 4, x, y - 0.4, z - 2.4, DARK));
  }
  parts.push(box(5, 3.2, 7, cfg.sam[0], 23.8, cfg.sam[2], DARK, -0.3), box(5, 3.2, 7, -37, 23.8, -20, DARK, 0.3));

  const parked: [number, number, number][] = [
    [27, -28, 0.7], [28, -8, 0.7], [31, 40, -0.6], [31, 58, -0.6], [-31, 62, 1.3], [-31, 80, 1.3], [27, 110, -2.3], [22, 130, -2.5],
  ];
  for (const [x, z, angle] of parked) {
    const g = aircraft.parkedGeometry();
    g.scale(0.8, 0.8, 0.8);
    g.rotateY(angle);
    g.translate(x, 22.95, z);
    parts.push(g);
  }

  for (let z = -100; z <= 130; z += 23) {
    parts.push(box(1.6, 1.2, 5, 40.6, 21, z * 0.9 + 6, DARK), box(1.6, 1.2, 5, -40.4, 21, z, DARK));
  }
  return parts;
}

function deckTexture() {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 1600;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const X = (x: number) => ((x + 45) / 90) * canvas.width;
  const Z = (z: number) => ((z + 160) / 320) * canvas.height;
  const line = (points: [number, number][], color: string, width: number, dash: number[] = []) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.setLineDash(dash);
    g.beginPath();
    points.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
    g.stroke();
  };

  g.fillStyle = "#3a4046";
  g.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 4500; i++) {
    g.fillStyle = i % 2 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.09)";
    g.fillRect((i * 97.3) % canvas.width, (i * 57.9 + (i % 13) * 31) % canvas.height, 2 + (i % 5), 3 + (i % 9));
  }
  for (let z = -150; z < 160; z += 16) line([[-45, z], [45, z]], "rgba(0,0,0,0.22)", 1);
  // Angled landing lane.
  line([[13, 150], [-30, -62]], "#e9e9df", 3, [26, 20]);
  line([[2, 153], [-41, -58]], "#e9e9df", 4);
  line([[25, 148], [-19, -68]], "#e9e9df", 4);
  for (const z of [86, 100, 114, 128]) line([[-10, z + 5], [21, z - 2]], "#15181a", 3);
  // Catapult tracks on the bow and waist.
  for (const x of [-4, 9]) {
    line([[x, -55], [x, -152]], "#14171a", 7);
    line([[x - 1, -55], [x - 1, -152]], "#b9bfc4", 1.5);
    line([[x + 1, -55], [x + 1, -152]], "#b9bfc4", 1.5);
  }
  line([[21, -120], [21, 145]], "#c9402f", 4, [18, 12]);
  g.setLineDash([]);
  g.strokeStyle = "#d3ab2c";
  g.lineWidth = 4;
  for (const [x, z] of [[24, -42], [25, 66], [-38, 36]]) g.strokeRect(X(x), Z(z), X(13) - X(0), Z(24) - Z(0));
  g.fillStyle = "#e9e9df";
  g.font = "bold 92px sans-serif";
  g.textAlign = "center";
  g.fillText("79", X(2.5), Z(-132));

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

interface Lamp {
  at: V3;
  color: number;
}

const lamp = (x: number, y: number, z: number, color: number): Lamp => ({ at: [x, y, z], color });

function lampGeometry(lamps: Lamp[]) {
  const positions = new Float32Array(lamps.length * 3);
  const colors = new Float32Array(lamps.length * 3);
  const c = new Color();
  lamps.forEach((l, i) => {
    positions.set(l.at, i * 3);
    c.setHex(l.color).toArray(colors, i * 3);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new BufferAttribute(colors, 3));
  return geometry;
}

/** Point lights with a minimum on-screen size, so the fleet can be spotted at night. */
const lampMaterial = () =>
  new ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      varying vec3 vColor;
      void main() {
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(520.0 * projectionMatrix[1][1] / -mv.z, 2.4, 9.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        if (length(gl_PointCoord - 0.5) > 0.5) discard;
        gl_FragColor = vec4(vColor * 3.0, 1.0);
        ${OUTPUT_CHUNKS}
      }`,
  });

export class ShipFactory {
  private readonly hullMaterial = new MeshStandardMaterial({ vertexColors: true, metalness: 0.3, roughness: 0.62 });
  private readonly lampMaterial = lampMaterial();
  private readonly deckMaterial: MeshStandardMaterial;
  private readonly deck: BufferGeometry;
  private readonly cache = new Map<ShipClassId, { body: BufferGeometry; radar: BufferGeometry; lights: BufferGeometry; radarPos: V3 }>();

  constructor(private readonly aircraft: AircraftFactory) {
    const map = deckTexture();
    this.deckMaterial = new MeshStandardMaterial({ map, color: map ? 0xffffff : DECK, roughness: 0.9, metalness: 0.05, envMapIntensity: 0.35 });
    this.deck = new ShapeGeometry(deckShape());
    const p = this.deck.getAttribute("position");
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      uv[i * 2] = (p.getX(i) + 45) / 90;
      uv[i * 2 + 1] = 1 - (-p.getY(i) + 160) / 320;
    }
    this.deck.setAttribute("uv", new BufferAttribute(uv, 2));
    this.deck.rotateX(-Math.PI / 2);
    this.deck.translate(0, 22.27, 0);
  }

  private build(classId: ShipClassId) {
    const cfg = SHIPS[classId];
    const scale = classId === "frigate" ? 0.8 : 1;
    const isCarrier = classId === "carrier";
    const body = merge(isCarrier ? carrierParts(this.aircraft) : escortParts(cfg, scale));
    const radarSize = isCarrier ? 13 : 7.5 * scale;
    const radar = merge([
      box(radarSize, radarSize * 0.3, 0.7, 0, 1.2, 0, PANEL),
      box(radarSize * 0.92, radarSize * 0.22, 0.2, 0, 1.2, -0.5, 0xb8c2ca),
      cylinder(0.5, 0.7, 1.8, 0, -0.3, 0, DARK),
    ]);
    const zone = zonePos(cfg, "radar");
    const radarPos: V3 = isCarrier ? [29, 65, 3] : [0, zone[1] + 1, zone[2]];

    const lamps: Lamp[] = [];
    if (isCarrier) {
      for (let i = 0; i < DECK_OUTLINE.length; i++) {
        const a = DECK_OUTLINE[i];
        const b = DECK_OUTLINE[(i + 1) % DECK_OUTLINE.length];
        const steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 17));
        for (let k = 0; k < steps; k++) {
          const t = k / steps;
          lamps.push(lamp(a[0] + (b[0] - a[0]) * t, 22.8, a[1] + (b[1] - a[1]) * t, 0xffb347));
        }
      }
      for (let z = -55; z <= 140; z += 13) lamps.push(lamp(13 - ((140 - z) / 202) * 43, 22.6, z, 0x7dffb0));
      lamps.push(lamp(29, 67.5, 3, 0xff2a2a));
    } else {
      const half = cfg.length / 2;
      lamps.push(
        lamp(0, zone[1] + 3.5, zone[2], 0xff2a2a),
        lamp(-cfg.beam / 2, cfg.deck + 0.8, -half * 0.3, 0xff2a2a),
        lamp(cfg.beam / 2, cfg.deck + 0.8, -half * 0.3, 0x2aff6a),
        lamp(0, cfg.deck + 1.2, half - 3, 0xffffff),
        lamp(0, cfg.deck + 14 * scale, -cfg.length * 0.08 - 13, 0xffe2a8),
      );
    }
    return { body, radar, lights: lampGeometry(lamps), radarPos };
  }

  create(classId: ShipClassId): ShipModel {
    let entry = this.cache.get(classId);
    if (!entry) this.cache.set(classId, (entry = this.build(classId)));
    const group = new Group();
    const radar = new Mesh(entry.radar, this.hullMaterial);
    radar.position.set(...entry.radarPos);
    const lights = new Points(entry.lights, this.lampMaterial);
    group.add(new Mesh(entry.body, this.hullMaterial), radar, lights);
    if (classId === "carrier") group.add(new Mesh(this.deck, this.deckMaterial));
    return { group, radar, lights };
  }

  dispose() {
    for (const e of this.cache.values()) {
      e.body.dispose();
      e.radar.dispose();
      e.lights.dispose();
    }
    this.cache.clear();
    this.deck.dispose();
    this.deckMaterial.map?.dispose();
    this.deckMaterial.dispose();
    this.hullMaterial.dispose();
    this.lampMaterial.dispose();
  }
}
