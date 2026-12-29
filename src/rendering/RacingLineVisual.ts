import * as THREE from 'three';
import { AIRacingLine } from '../game/ai/AIRacingLine';

// Ribbon sits just above the asphalt with a translucent chevron texture pointing forward.
const LINE_HALF_WIDTH = 0.34;
const SURFACE_OFFSET = 0.075;
const TEXTURE_TILE_LENGTH = 3.2; // metres per chevron tile
const ACCENT_COLOR = 0x66d9ff;

function createChevronTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Soft glow underlay for legibility against dark asphalt
    ctx.strokeStyle = 'rgba(102, 217, 255, 0.35)';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawChevrons = (width: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      for (const y of [54, 30, 6]) {
        ctx.beginPath();
        ctx.moveTo(6, y);
        ctx.lineTo(32, y - 10);
        ctx.lineTo(58, y);
        ctx.stroke();
      }
    };

    drawChevrons(16, 'rgba(102, 217, 255, 0.35)');
    drawChevrons(9, 'rgba(214, 244, 255, 0.95)');
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Renders the AI racing line as a translucent chevron ribbon on the road surface
 * so the player can see and follow the optimal path.
 */
export class RacingLineVisual {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly texture: THREE.CanvasTexture | null = null;

  constructor(line: AIRacingLine) {
    const points = line.points;
    const count = points.length;
    const positions = new Float32Array((count + 1) * 2 * 3);
    const uvs = new Float32Array((count + 1) * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i <= count; i++) {
      const p = points[i % count];
      const lat = p.normal;
      const v = i === count ? line.totalLength / TEXTURE_TILE_LENGTH : p.distance / TEXTURE_TILE_LENGTH;
      const base = i * 2;
      const off = base * 3;

      // Left edge
      positions[off] = p.position.x - lat.x * LINE_HALF_WIDTH;
      positions[off + 1] = p.position.y - lat.y * LINE_HALF_WIDTH + SURFACE_OFFSET;
      positions[off + 2] = p.position.z - lat.z * LINE_HALF_WIDTH;
      // Right edge
      positions[off + 3] = p.position.x + lat.x * LINE_HALF_WIDTH;
      positions[off + 4] = p.position.y + lat.y * LINE_HALF_WIDTH + SURFACE_OFFSET;
      positions[off + 5] = p.position.z + lat.z * LINE_HALF_WIDTH;

      const uvOff = base * 2;
      uvs[uvOff] = 0;
      uvs[uvOff + 1] = v;
      uvs[uvOff + 2] = 1;
      uvs[uvOff + 3] = v;

      if (i < count) {
        const a = base;
        const b = base + 1;
        const c = base + 2;
        const d = base + 3;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();

    if (typeof document !== 'undefined') {
      this.texture = createChevronTexture();
    }

    this.material = new THREE.MeshBasicMaterial({
      color: this.texture ? 0xffffff : ACCENT_COLOR,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      ...(this.texture ? { map: this.texture } : {})
    });
    this.material.toneMapped = false;

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'racing-line-visual';
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
  }

  public setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  public get visible(): boolean {
    return this.mesh.visible;
  }

  /** Gently scrolls the chevrons forward so the line reads as a direction of travel. */
  public update(dt: number): void {
    if (this.texture && this.mesh.visible) {
      this.texture.offset.y -= dt * 0.6;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture?.dispose();
  }
}
