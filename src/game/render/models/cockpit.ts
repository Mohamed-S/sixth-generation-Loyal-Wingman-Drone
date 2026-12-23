import {
  BufferGeometry,
  CanvasTexture,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from "three";
import { box, merge, paint } from "./geo";

function screenTexture(kind: number) {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#04140f";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "#39e6a0";
  g.lineWidth = 2;
  if (kind === 0) {
    for (const r of [20, 40, 58]) {
      g.beginPath();
      g.arc(64, 64, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.strokeRect(60, 60, 8, 8);
  } else if (kind === 1) {
    for (let i = 0; i < 6; i++) {
      g.fillStyle = i % 2 ? "#39e6a0" : "#2bb6d9";
      g.fillRect(12, 16 + i * 18, 40 + ((i * 37) % 60), 8);
    }
  } else {
    g.beginPath();
    g.moveTo(64, 18);
    g.lineTo(108, 96);
    g.lineTo(64, 80);
    g.lineTo(20, 96);
    g.closePath();
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** First-person cockpit, attached to the player's aircraft. */
export function createCockpit() {
  const group = new Group();
  const structure = merge([
    box(2.3, 0.3, 0.55, 0, 0.8, -5, 0x1a2027),
    box(2.45, 0.07, 0.32, 0, 0.98, -5.12, 0x0d1116),
    box(0.45, 0.22, 2.4, -1.08, 0.6, -3.9, 0x171c22),
    box(0.45, 0.22, 2.4, 1.08, 0.6, -3.9, 0x171c22),
    box(0.07, 0.07, 3, -1.27, 0.76, -3.9, 0x343d47),
    box(0.07, 0.07, 3, 1.27, 0.76, -3.9, 0x343d47),
  ]);
  const bow = new TorusGeometry(1.27, 0.04, 8, 40, Math.PI);
  bow.translate(0, 0.75, -5.35);
  const frame = merge([structure, paint(bow, 0x2b333c)]);
  const frameMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.35, emissive: 0x070c11 });
  group.add(new Mesh(frame, frameMaterial));

  // Instrument lighting keeps the cockpit readable at night.
  const strips = merge([
    box(2.3, 0.006, 0.006, 0, 0.955, -4.722, 0x0f5c52),
    box(0.008, 0.008, 2.6, -1.22, 0.8, -3.9, 0x0f5c52),
    box(0.008, 0.008, 2.6, 1.22, 0.8, -3.9, 0x0f5c52),
  ]);
  const stripMaterial = new MeshBasicMaterial({ vertexColors: true });
  group.add(new Mesh(strips, stripMaterial));

  const screen = new PlaneGeometry(0.4, 0.24);
  const screenMaterials = [0, 1, 2].map((i) => {
    const map = screenTexture(i);
    return new MeshBasicMaterial({ map, color: map ? 0xffffff : 0x0d3b2c });
  });
  screenMaterials.forEach((material, i) => {
    const m = new Mesh(screen, material);
    m.position.set((i - 1) * 0.52, 0.82, -4.7);
    group.add(m);
  });

  const glassPoints = [
    new Vector3(-0.34, 1.0, -5.2),
    new Vector3(-0.29, 1.32, -5.2),
    new Vector3(0.29, 1.32, -5.2),
    new Vector3(0.34, 1.0, -5.2),
  ];
  const glassGeometry = new BufferGeometry().setFromPoints(glassPoints);
  const glassMaterial = new LineBasicMaterial({ color: 0x6ff5c0, transparent: true, opacity: 0.35 });
  group.add(new Line(glassGeometry, glassMaterial));
  // The pilot sits forward of the canopy origin so the nose does not fill the view.
  group.position.set(0, 0.25, -0.7);
  group.visible = false;

  return {
    group,
    dispose() {
      frame.dispose();
      strips.dispose();
      stripMaterial.dispose();
      frameMaterial.dispose();
      screen.dispose();
      screenMaterials.forEach((m) => {
        m.map?.dispose();
        m.dispose();
      });
      glassGeometry.dispose();
      glassMaterial.dispose();
      group.removeFromParent();
    },
  };
}
