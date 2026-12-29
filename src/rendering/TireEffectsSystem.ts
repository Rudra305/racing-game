import * as THREE from 'three';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { SurfaceType } from '../physics/SurfaceSystem';

const MAX_SEGMENTS = 720;
const SEGMENT_LIFETIME = 16.0;
const MIN_SEGMENT_LENGTH = 0.35;
const MAX_TELEPORT_GAP = 6.0;
const MARK_HALF_WIDTH = 0.125;

const MAX_SMOKE = 240;
const SMOKE_RATE = 42; // particles per second at full intensity

const WHEEL_OFFSETS = [
  { side: -1, axle: 1 },  // FL
  { side: 1, axle: 1 },   // FR
  { side: -1, axle: -1 }, // RL
  { side: 1, axle: -1 }   // RR
];

interface WheelTrailState {
  active: boolean;
  lx: number;
  ly: number;
  lz: number;
}

interface VehicleEffectState {
  trails: WheelTrailState[];
  smokeAccum: number;
}

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  growth: number;
  alpha: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Drift feedback layer: ring-buffered skid mark ribbons laid down by tires that are
 * sliding beyond their grip peak (or locked by the handbrake), plus pooled tire smoke
 * on tarmac and dust plumes when sliding on grass.
 */
export class TireEffectsSystem {
  public readonly group: THREE.Group = new THREE.Group();

  private readonly trailMesh: THREE.Mesh;
  private readonly markPositions: Float32Array;
  private readonly markAlphas: Float32Array;
  private readonly markBirths: Float32Array;
  private readonly markGeometry: THREE.BufferGeometry;
  private readonly markMaterial: THREE.ShaderMaterial;
  private quadCursor: number = 0;
  private marksDirty: boolean = false;

  private readonly smokePoints: THREE.Points;
  private readonly smokeParticles: SmokeParticle[];
  private readonly smokePositions: Float32Array;
  private readonly smokeSizes: Float32Array;
  private readonly smokeAlphas: Float32Array;
  private readonly smokeColors: Float32Array;
  private readonly smokeGeometry: THREE.BufferGeometry;
  private readonly smokeMaterial: THREE.ShaderMaterial;
  private readonly smokeTexture: THREE.CanvasTexture;
  private smokeCursor: number = 0;
  private smokeDirty: boolean = false;

  private readonly states: Map<VehiclePhysics, VehicleEffectState> = new Map();
  private time: number = 0;

  constructor() {
    // --- Skid mark ribbon geometry (pre-allocated ring buffer of quads) ---
    this.markPositions = new Float32Array(MAX_SEGMENTS * 4 * 3);
    this.markAlphas = new Float32Array(MAX_SEGMENTS * 4);
    this.markBirths = new Float32Array(MAX_SEGMENTS * 4).fill(-1e6);

    const indices = new Uint32Array(MAX_SEGMENTS * 6);
    for (let i = 0; i < MAX_SEGMENTS; i++) {
      const v = i * 4;
      const idx = i * 6;
      indices[idx] = v;
      indices[idx + 1] = v + 2;
      indices[idx + 2] = v + 1;
      indices[idx + 3] = v + 1;
      indices[idx + 4] = v + 2;
      indices[idx + 5] = v + 3;
    }

    this.markGeometry = new THREE.BufferGeometry();
    this.markGeometry.setAttribute('position', new THREE.BufferAttribute(this.markPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.markGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.markAlphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.markGeometry.setAttribute('aBirth', new THREE.BufferAttribute(this.markBirths, 1).setUsage(THREE.DynamicDrawUsage));
    this.markGeometry.setIndex(new THREE.BufferAttribute(indices, 1));

    this.markMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLifetime: { value: SEGMENT_LIFETIME },
        uColor: { value: new THREE.Color(0x0a0a0b) }
      },
      vertexShader: `
        attribute float aAlpha;
        attribute float aBirth;
        uniform float uTime;
        uniform float uLifetime;
        varying float vAlpha;
        void main() {
          float age = uTime - aBirth;
          float fade = clamp(1.0 - age / uLifetime, 0.0, 1.0);
          vAlpha = aAlpha * fade;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          gl_FragColor = vec4(uColor, vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide
    });

    this.trailMesh = new THREE.Mesh(this.markGeometry, this.markMaterial);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.renderOrder = 1;
    this.group.add(this.trailMesh);

    // --- Tire smoke / dust particle pool ---
    this.smokeParticles = [];
    this.smokePositions = new Float32Array(MAX_SMOKE * 3);
    this.smokeSizes = new Float32Array(MAX_SMOKE);
    this.smokeAlphas = new Float32Array(MAX_SMOKE);
    this.smokeColors = new Float32Array(MAX_SMOKE * 3);

    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokeParticles.push({
        active: false,
        x: 0, y: -9999, z: 0,
        vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, size: 1, growth: 1, alpha: 0,
        r: 1, g: 1, b: 1
      });
      this.smokePositions[i * 3 + 1] = -9999;
    }

    this.smokeGeometry = new THREE.BufferGeometry();
    this.smokeGeometry.setAttribute('position', new THREE.BufferAttribute(this.smokePositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.smokeGeometry.setAttribute('aSize', new THREE.BufferAttribute(this.smokeSizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.smokeGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.smokeAlphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.smokeGeometry.setAttribute('aColor', new THREE.BufferAttribute(this.smokeColors, 3).setUsage(THREE.DynamicDrawUsage));

    this.smokeTexture = this.createSmokeTexture();

    const pixelRatio = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.smokeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.smokeTexture },
        uScale: { value: 330 * pixelRatio }
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        uniform float uScale;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(1.0, -mvPosition.z), 1.0, 140.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          float mask = texture2D(uMap, gl_PointCoord).a;
          float alpha = mask * vAlpha;
          if (alpha <= 0.003) discard;
          gl_FragColor = vec4(vColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false
    });

    this.smokePoints = new THREE.Points(this.smokeGeometry, this.smokeMaterial);
    this.smokePoints.frustumCulled = false;
    this.smokePoints.renderOrder = 3;
    this.smokePoints.visible = false;
    this.group.add(this.smokePoints);
  }

  private createSmokeTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.5)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  private getState(physics: VehiclePhysics): VehicleEffectState {
    let state = this.states.get(physics);
    if (!state) {
      state = {
        trails: [
          { active: false, lx: 0, ly: 0, lz: 0 },
          { active: false, lx: 0, ly: 0, lz: 0 },
          { active: false, lx: 0, ly: 0, lz: 0 },
          { active: false, lx: 0, ly: 0, lz: 0 }
        ],
        smokeAccum: 0
      };
      this.states.set(physics, state);
    }
    return state;
  }

  /**
   * Steps tire effects for every active vehicle. Call once per rendered frame.
   */
  public update(dt: number, vehicles: VehiclePhysics[]): void {
    const step = Math.min(dt, 0.05);
    this.time += step;
    this.markMaterial.uniforms.uTime.value = this.time;

    for (let v = 0; v < vehicles.length; v++) {
      this.updateVehicle(step, vehicles[v]);
    }

    this.updateSmokeParticles(step);

    if (this.marksDirty) {
      (this.markGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.markGeometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.markGeometry.attributes.aBirth as THREE.BufferAttribute).needsUpdate = true;
      this.marksDirty = false;
    }
  }

  private updateVehicle(dt: number, physics: VehiclePhysics): void {
    const state = this.getState(physics);
    const speed = Math.abs(physics.forwardSpeed);
    const forces = physics.tireSystem.lastForces;
    const telem = physics.telemetry;
    const surface = telem.surface;
    const onTarmac = surface === SurfaceType.ASPHALT || surface === SurfaceType.KERB;
    const drifting = physics.tireSystem.isDrifting && speed > 7;
    const handbrakeSlide = telem.handbrake && speed > 5;
    const airborne = physics.isAirborne;

    const rearSlip = forces ? Math.abs(forces.rearSlipAngle) : 0;
    const frontSlip = forces ? Math.abs(forces.frontSlipAngle) : 0;

    // Rear tires: drift / handbrake lock / sliding well past the Pacejka peak
    let rearIntensity = 0;
    if (drifting || handbrakeSlide) {
      rearIntensity = Math.min(1, 0.42 + rearSlip * 0.9 + (telem.handbrake ? 0.25 : 0));
    } else if (rearSlip > 0.15) {
      rearIntensity = Math.min(0.75, (rearSlip - 0.15) * 5.5);
    }

    // Front tires: understeer scrub or heavy straight-line braking
    let frontIntensity = frontSlip > 0.17 ? Math.min(0.6, (frontSlip - 0.17) * 5.0) : 0;
    if (!airborne && telem.brake > 0.9 && speed > 18 && frontSlip > 0.1) {
      frontIntensity = Math.max(frontIntensity, 0.45);
    }
    if (speed < 3 || airborne) {
      rearIntensity = 0;
      frontIntensity = 0;
    }

    const heading = physics.heading;
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const rx = Math.cos(heading);
    const rz = -Math.sin(heading);
    const dims = physics.config.dimensions;
    const halfTrack = dims.trackWidth * 0.5;
    const halfBase = dims.wheelBase * 0.5;
    const baseY = physics.position.y + 0.03;

    // Track wheel contact points and lay skid marks on tarmac
    for (let w = 0; w < 4; w++) {
      const offset = WHEEL_OFFSETS[w];
      const lateral = offset.side * halfTrack;
      const longitudinal = offset.axle * halfBase;
      const wx = physics.position.x + fx * longitudinal + rx * lateral;
      const wz = physics.position.z + fz * longitudinal + rz * lateral;
      const trail = state.trails[w];
      const intensity = onTarmac ? (offset.axle > 0 ? frontIntensity : rearIntensity) : 0;

      if (intensity <= 0.08) {
        trail.active = false;
        continue;
      }

      if (!trail.active) {
        trail.active = true;
        trail.lx = wx;
        trail.ly = baseY;
        trail.lz = wz;
        continue;
      }

      const dx = wx - trail.lx;
      const dz = wz - trail.lz;
      const dist = Math.hypot(dx, dz);
      if (dist < MIN_SEGMENT_LENGTH) continue;

      if (dist > MAX_TELEPORT_GAP) {
        trail.lx = wx;
        trail.ly = baseY;
        trail.lz = wz;
        continue;
      }

      this.addMarkSegment(trail.lx, trail.ly, trail.lz, wx, baseY, wz, MARK_HALF_WIDTH, 0.28 + intensity * 0.42);
      trail.lx = wx;
      trail.ly = baseY;
      trail.lz = wz;
    }

    // Smoke on tarmac, dust on grass: emitted from the rear axle
    let emission = 0;
    let isDust = false;
    if (onTarmac) {
      emission = Math.max(rearIntensity, frontIntensity * 0.5);
    } else if (surface === SurfaceType.GRASS && speed > 6) {
      emission = Math.min(0.85, 0.25 + speed / 80 + rearIntensity * 0.5);
      isDust = true;
    }

    if (emission <= 0.08) {
      state.smokeAccum = 0;
      return;
    }

    state.smokeAccum += dt * SMOKE_RATE * emission;
    while (state.smokeAccum >= 1) {
      state.smokeAccum -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const lateral = side * halfTrack + (Math.random() - 0.5) * 0.25;
      const longitudinal = -halfBase - 0.1 - Math.random() * 0.2;
      const px = physics.position.x + fx * longitudinal + rx * lateral;
      const pz = physics.position.z + fz * longitudinal + rz * lateral;
      const py = baseY + 0.12 + Math.random() * 0.12;

      const carVx = fx * physics.forwardSpeed;
      const carVz = fz * physics.forwardSpeed;
      const inherit = 0.18;
      this.spawnSmoke(
        px, py, pz,
        carVx * inherit + (Math.random() - 0.5) * 1.1 - rx * side * 0.35,
        0.45 + Math.random() * 0.85,
        carVz * inherit + (Math.random() - 0.5) * 1.1 - rz * side * 0.35,
        emission,
        isDust
      );
    }
  }

  private spawnSmoke(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    intensity: number,
    isDust: boolean
  ): void {
    const p = this.smokeParticles[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;

    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = 0;
    p.maxLife = 0.55 + Math.random() * 0.55 + intensity * 0.25;
    p.size = 0.55 + Math.random() * 0.35;
    p.growth = 1.4 + Math.random() * 1.1;
    p.alpha = (isDust ? 0.34 : 0.44) + intensity * 0.16;

    if (isDust) {
      p.r = 0.6 + Math.random() * 0.08;
      p.g = 0.5 + Math.random() * 0.07;
      p.b = 0.36 + Math.random() * 0.06;
    } else {
      const tone = 0.76 + Math.random() * 0.1;
      p.r = tone;
      p.g = tone;
      p.b = tone + 0.03;
    }
  }

  private updateSmokeParticles(dt: number): void {
    let activeCount = 0;
    const drag = Math.exp(-1.7 * dt);

    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = this.smokeParticles[i];
      const idx = i * 3;

      if (!p.active) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.smokePositions[idx + 1] = -9999;
        this.smokeAlphas[i] = 0;
        this.smokeDirty = true;
        continue;
      }

      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * drag + 0.35 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.life / p.maxLife;
      this.smokePositions[idx] = p.x;
      this.smokePositions[idx + 1] = p.y;
      this.smokePositions[idx + 2] = p.z;
      this.smokeSizes[i] = p.size + p.growth * t;
      this.smokeAlphas[i] = p.alpha * (1 - t) * (1 - t * 0.35);
      this.smokeColors[idx] = p.r;
      this.smokeColors[idx + 1] = p.g;
      this.smokeColors[idx + 2] = p.b;
      activeCount++;
      this.smokeDirty = true;
    }

    this.smokePoints.visible = activeCount > 0;
    if (this.smokeDirty) {
      (this.smokeGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.smokeGeometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.smokeGeometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.smokeGeometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      this.smokeDirty = false;
    }
  }

  private addMarkSegment(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    halfWidth: number,
    alpha: number
  ): void {
    let dirX = bx - ax;
    let dirZ = bz - az;
    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) return;
    dirX /= len;
    dirZ /= len;

    const sideX = -dirZ * halfWidth;
    const sideZ = dirX * halfWidth;

    const quad = this.quadCursor;
    this.quadCursor = (this.quadCursor + 1) % MAX_SEGMENTS;

    const pBase = quad * 4 * 3;
    // v0 = previous left, v1 = previous right, v2 = current left, v3 = current right
    this.markPositions[pBase] = ax + sideX;
    this.markPositions[pBase + 1] = ay;
    this.markPositions[pBase + 2] = az + sideZ;

    this.markPositions[pBase + 3] = ax - sideX;
    this.markPositions[pBase + 4] = ay;
    this.markPositions[pBase + 5] = az - sideZ;

    this.markPositions[pBase + 6] = bx + sideX;
    this.markPositions[pBase + 7] = by;
    this.markPositions[pBase + 8] = bz + sideZ;

    this.markPositions[pBase + 9] = bx - sideX;
    this.markPositions[pBase + 10] = by;
    this.markPositions[pBase + 11] = bz - sideZ;

    const aBase = quad * 4;
    this.markAlphas[aBase] = alpha;
    this.markAlphas[aBase + 1] = alpha;
    this.markAlphas[aBase + 2] = alpha;
    this.markAlphas[aBase + 3] = alpha;

    this.markBirths[aBase] = this.time;
    this.markBirths[aBase + 1] = this.time;
    this.markBirths[aBase + 2] = this.time;
    this.markBirths[aBase + 3] = this.time;

    this.marksDirty = true;
  }

  /** Removes every skid mark and smoke particle (race restart, track switch). */
  public clear(): void {
    for (const state of this.states.values()) {
      for (const trail of state.trails) trail.active = false;
      state.smokeAccum = 0;
    }
    this.markBirths.fill(-1e6);
    this.markAlphas.fill(0);
    (this.markGeometry.attributes.aBirth as THREE.BufferAttribute).needsUpdate = true;
    (this.markGeometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    this.quadCursor = 0;

    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = this.smokeParticles[i];
      p.active = false;
      this.smokePositions[i * 3 + 1] = -9999;
      this.smokeAlphas[i] = 0;
    }
    (this.smokeGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    this.smokePoints.visible = false;
    this.smokeCursor = 0;
  }

  public dispose(): void {
    this.markGeometry.dispose();
    this.markMaterial.dispose();
    this.smokeGeometry.dispose();
    this.smokeMaterial.dispose();
    this.smokeTexture.dispose();
    this.states.clear();
  }
}
