import * as THREE from 'three';
import { TrackSampler } from '../../tracks/TrackSampler';
import { SPORTS_CAR_CONFIG } from '../../vehicles/VehicleConfig';
import { computeSpeedEnvelope } from './AISpeedProfile';

export interface AIRacingPoint {
  index: number;
  distance: number;
  position: THREE.Vector3;       // 3D position on optimized racing line
  centerPosition: THREE.Vector3; // 3D position on track centerline
  tangent: THREE.Vector3;        // Tangent along racing line
  normal: THREE.Vector3;         // Banked right / normal
  lateralOffset: number;         // Signed offset from centerline (meters)
  curvature: number;             // Horizontal curvature of the racing line (1/m)
  width: number;                 // Track road width
  targetSpeed: number;           // Reference cornering speed for a GT-class car (m/s)
}

// Half car width plus a safety buffer so every car keeps two wheels on asphalt.
const ROAD_MARGIN = 1.35;
// Iterations of constrained biharmonic relaxation (minimises curvature / bending energy).
const OPTIMIZE_ITERATIONS = 600;
const RELAXATION_STEP = 0.6;

export class AIRacingLine {
  public readonly points: AIRacingPoint[] = [];
  public readonly totalLength: number;
  public readonly totalPoints: number;

  private readonly _sampledPoint: AIRacingPoint = {
    index: 0,
    distance: 0,
    position: new THREE.Vector3(),
    centerPosition: new THREE.Vector3(),
    tangent: new THREE.Vector3(0, 0, 1),
    normal: new THREE.Vector3(1, 0, 0),
    lateralOffset: 0,
    curvature: 0,
    width: 12,
    targetSpeed: 0
  };

  constructor(sampler: TrackSampler) {
    this.totalLength = sampler.totalLength;
    this.totalPoints = sampler.totalSamples;
    this.computeRacingLine(sampler);
  }

  private computeRacingLine(sampler: TrackSampler): void {
    const count = sampler.totalSamples;
    const samples = sampler.samples;

    // 1. Lateral corridor limits per sample (car must fit inside the asphalt).
    const minOffset = new Float64Array(count);
    const maxOffset = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const limit = Math.max(0.0, samples[i].width * 0.5 - ROAD_MARGIN);
      minOffset[i] = -limit;
      maxOffset[i] = limit;
    }

    // 2. Constrained minimum-curvature relaxation.
    // Each point is pulled toward the biharmonic minimum of its neighbours
    // (4*(p-1 + p+1) - (p-2 + p+2)) / 6, then projected back onto the road cross-section.
    const positions: THREE.Vector3[] = samples.map((s) => s.position.clone());
    const targets: THREE.Vector3[] = samples.map(() => new THREE.Vector3());

    for (let iter = 0; iter < OPTIMIZE_ITERATIONS; iter++) {
      for (let i = 0; i < count; i++) {
        const pm2 = positions[(i - 2 + count) % count];
        const pm1 = positions[(i - 1 + count) % count];
        const pp1 = positions[(i + 1) % count];
        const pp2 = positions[(i + 2) % count];
        targets[i].set(
          (4.0 * (pm1.x + pp1.x) - (pm2.x + pp2.x)) / 6.0,
          (4.0 * (pm1.y + pp1.y) - (pm2.y + pp2.y)) / 6.0,
          (4.0 * (pm1.z + pp1.z) - (pm2.z + pp2.z)) / 6.0
        );
      }

      for (let i = 0; i < count; i++) {
        const s = samples[i];
        const targetOffset = (targets[i].x - s.position.x) * s.bankedRight.x +
                             (targets[i].y - s.position.y) * s.bankedRight.y +
                             (targets[i].z - s.position.z) * s.bankedRight.z;
        const clampedTarget = Math.max(minOffset[i], Math.min(maxOffset[i], targetOffset));
        const currentOffset = (positions[i].x - s.position.x) * s.bankedRight.x +
                              (positions[i].y - s.position.y) * s.bankedRight.y +
                              (positions[i].z - s.position.z) * s.bankedRight.z;
        const nextOffset = currentOffset + (clampedTarget - currentOffset) * RELAXATION_STEP;
        positions[i].copy(s.position).addScaledVector(s.bankedRight, nextOffset);
      }
    }

    // 3. Light smoothing to remove single-sample kinks, then re-clamp to the road.
    const rawOffsets = new Float64Array(count);
    const smoothOffsets = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const s = samples[i];
      const dx = positions[i].x - s.position.x;
      const dy = positions[i].y - s.position.y;
      const dz = positions[i].z - s.position.z;
      rawOffsets[i] = dx * s.bankedRight.x + dy * s.bankedRight.y + dz * s.bankedRight.z;
    }
    const kernel = [1, 4, 6, 4, 1];
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let k = -2; k <= 2; k++) {
        sum += rawOffsets[(i + k + count) % count] * kernel[k + 2];
      }
      const smoothed = sum / 16;
      smoothOffsets[i] = Math.max(minOffset[i], Math.min(maxOffset[i], smoothed));
    }
    for (let i = 0; i < count; i++) {
      positions[i].copy(samples[i].position).addScaledVector(samples[i].bankedRight, smoothOffsets[i]);
    }

    // 4. Geometric properties of the optimised line (segment lengths, headings, curvature).
    const segLen = new Float64Array(count);
    const headings = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const a = positions[i];
      const b = positions[(i + 1) % count];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      segLen[i] = Math.max(0.001, Math.sqrt(dx * dx + dz * dz));
      headings[i] = Math.atan2(dx, dz);
    }

    const rawCurvature = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const prevIdx = (i - 1 + count) % count;
      let dhPrev = headings[i] - headings[prevIdx];
      if (dhPrev > Math.PI) dhPrev -= Math.PI * 2;
      if (dhPrev < -Math.PI) dhPrev += Math.PI * 2;
      // Total heading change across the two segments touching sample i.
      rawCurvature[i] = Math.abs(dhPrev) / Math.max(0.001, (segLen[prevIdx] + segLen[i]) * 0.5);
    }

    const curvatures = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let k = -2; k <= 2; k++) {
        sum += rawCurvature[(i + k + count) % count] * kernel[k + 2];
      }
      curvatures[i] = sum / 16;
    }

    // 5. Reference speed profile for a balanced GT car (per-car profiles are computed in AISpeedProfile).
    const referenceSpeeds = computeSpeedEnvelope(curvatures, SPORTS_CAR_CONFIG, this.totalLength, {
      gripUsage: 0.9
    });

    // 6. Build the racing line points.
    const tangent = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const s = samples[i];
      const prev = positions[(i - 1 + count) % count];
      const next = positions[(i + 1) % count];
      tangent.subVectors(next, prev);
      if (tangent.lengthSq() < 1e-6) tangent.copy(s.tangent);
      else tangent.normalize();

      this.points.push({
        index: i,
        distance: s.distance,
        position: positions[i],
        centerPosition: s.position.clone(),
        tangent: tangent.clone(),
        normal: s.bankedRight.clone(),
        lateralOffset: smoothOffsets[i],
        curvature: curvatures[i],
        width: s.width,
        targetSpeed: referenceSpeeds[i]
      });
    }
  }

  /**
   * Samples the racing line at an exact distance along the circuit with linear
   * interpolation between samples. Returns a reused object (do not retain it).
   */
  public getPointAtDistance(distance: number): AIRacingPoint {
    const count = this.totalPoints;
    const wrapped = ((distance % this.totalLength) + this.totalLength) % this.totalLength;
    const exact = (wrapped / this.totalLength) * count;
    const i0 = Math.floor(exact) % count;
    const i1 = (i0 + 1) % count;
    const f = exact - Math.floor(exact);

    const a = this.points[i0];
    const b = this.points[i1];
    const out = this._sampledPoint;

    out.index = i0;
    out.distance = wrapped;
    out.position.lerpVectors(a.position, b.position, f);
    out.centerPosition.lerpVectors(a.centerPosition, b.centerPosition, f);
    out.tangent.lerpVectors(a.tangent, b.tangent, f);
    if (out.tangent.lengthSq() < 1e-6) out.tangent.copy(a.tangent);
    else out.tangent.normalize();
    out.normal.lerpVectors(a.normal, b.normal, f);
    if (out.normal.lengthSq() < 1e-6) out.normal.copy(a.normal);
    else out.normal.normalize();
    out.lateralOffset = a.lateralOffset + (b.lateralOffset - a.lateralOffset) * f;
    out.curvature = a.curvature + (b.curvature - a.curvature) * f;
    out.width = a.width + (b.width - a.width) * f;
    out.targetSpeed = a.targetSpeed + (b.targetSpeed - a.targetSpeed) * f;
    return out;
  }
}
