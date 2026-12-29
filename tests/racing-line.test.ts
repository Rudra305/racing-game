import { describe, expect, it } from 'vitest';
import { AIRacingLine } from '../src/game/ai/AIRacingLine';
import { computeSpeedEnvelope } from '../src/game/ai/AISpeedProfile';
import { SPORTS_CAR_CONFIG } from '../src/vehicles/VehicleConfig';
import { getRacingLine, getTrack, TRACK_DEFINITIONS } from './helpers/trackSim';

const TRACK_IDS = Object.keys(TRACK_DEFINITIONS);
// Largest car half width in the game is ~1.01m (Supercar 2.02m wide).
const MAX_CAR_HALF_WIDTH = 1.05;

function centerlineCurvatures(trackId: string): Float64Array {
  const track = getTrack(trackId);
  const samples = track.sampler.samples;
  const n = samples.length;
  const segLen = new Float64Array(n);
  const headings = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = samples[i].position;
    const b = samples[(i + 1) % n].position;
    segLen[i] = Math.hypot(b.x - a.x, b.z - a.z);
    headings[i] = Math.atan2(b.x - a.x, b.z - a.z);
  }
  const curv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    let dh = headings[i] - headings[prev];
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    curv[i] = Math.abs(dh) / Math.max(0.001, (segLen[prev] + segLen[i]) * 0.5);
  }
  return curv;
}

function theoreticalLapTime(speeds: ArrayLike<number>, totalLength: number): number {
  const count = speeds.length;
  const ds = totalLength / count;
  let t = 0;
  for (let i = 0; i < count; i++) t += ds / speeds[i];
  return t;
}

describe.each(TRACK_IDS)('AIRacingLine — complete circuit %s', (trackId) => {
  const track = getTrack(trackId);
  const line = getRacingLine(trackId);
  const n = line.points.length;

  it('stays completely on the asphalt with room for a car', () => {
    expect(n).toBe(track.sampler.totalSamples);
    for (const p of line.points) {
      const roadHalf = p.width * 0.5;
      expect(Number.isFinite(p.lateralOffset)).toBe(true);
      expect(Math.abs(p.lateralOffset) + MAX_CAR_HALF_WIDTH).toBeLessThanOrEqual(roadHalf + 1e-6);
      // Every point must lie on the road surface, offset laterally from its centerline sample
      expect(p.position.distanceTo(p.centerPosition)).toBeCloseTo(Math.abs(p.lateralOffset), 3);
    }
  });

  it('is a continuous, smooth path with no jumps across the full loop', () => {
    const avgSpacing = line.totalLength / n;
    let maxStep = 0;
    let maxHeadingChange = 0;
    let maxOffsetJump = 0;
    for (let i = 0; i < n; i++) {
      const a = line.points[i];
      const b = line.points[(i + 1) % n];
      const step = a.position.distanceTo(b.position);
      maxStep = Math.max(maxStep, step);
      expect(Math.abs(b.lateralOffset - a.lateralOffset)).toBeLessThan(avgSpacing * 0.5);

      let dH = Math.atan2(b.tangent.x, b.tangent.z) - Math.atan2(a.tangent.x, a.tangent.z);
      while (dH > Math.PI) dH -= Math.PI * 2;
      while (dH < -Math.PI) dH += Math.PI * 2;
      maxHeadingChange = Math.max(maxHeadingChange, Math.abs(dH));
      maxOffsetJump = Math.max(maxOffsetJump, Math.abs(b.lateralOffset - a.lateralOffset));
    }
    expect(maxStep).toBeLessThan(avgSpacing * 1.8);
    expect(maxStep).toBeGreaterThan(avgSpacing * 0.4);
    expect(maxHeadingChange).toBeLessThan(0.45);
    expect(maxOffsetJump).toBeLessThan(avgSpacing * 0.5);
    expect(line.points[0].position.distanceTo(line.points[n - 1].position)).toBeLessThan(avgSpacing * 2.2);
  });

  it('reduces curvature (RMS and peak) and lap time compared to the track centerline', () => {
    const centerCurv = centerlineCurvatures(trackId);
    let centerSq = 0;
    let centerMax = 0;
    for (let i = 0; i < n; i++) {
      centerSq += centerCurv[i] * centerCurv[i];
      centerMax = Math.max(centerMax, centerCurv[i]);
    }
    const centerRms = Math.sqrt(centerSq / n);

    let lineSq = 0;
    let lineMax = 0;
    for (const p of line.points) {
      expect(p.curvature).toBeGreaterThan(0);
      expect(p.curvature).toBeLessThan(0.5);
      lineSq += p.curvature * p.curvature;
      lineMax = Math.max(lineMax, p.curvature);
    }
    const lineRms = Math.sqrt(lineSq / n);

    // The optimised line must be measurably smoother than the centerline
    expect(lineRms).toBeLessThan(centerRms * 0.92);
    expect(lineMax).toBeLessThan(centerMax * 0.8);

    const centerSpeeds = computeSpeedEnvelope(centerCurv, SPORTS_CAR_CONFIG, line.totalLength);
    const centerLap = theoreticalLapTime(centerSpeeds, line.totalLength);
    const lineLap = theoreticalLapTime(line.points.map((p) => p.targetSpeed), line.totalLength);
    expect(lineLap).toBeLessThan(centerLap * 0.99);
    expect(lineLap).toBeGreaterThan(25);
    expect(lineLap).toBeLessThan(80);
  });

  it('assigns physically feasible corner speeds: slow in corners, fast on straights, brake-feasible', () => {
    const speeds = line.points.map((p) => p.targetSpeed);
    const minSpeed = Math.min(...speeds);
    const maxSpeed = Math.max(...speeds);
    expect(minSpeed).toBeGreaterThanOrEqual(7);
    expect(maxSpeed).toBeLessThanOrEqual(92);
    expect(minSpeed).toBeLessThan(30);   // at least one real corner
    expect(maxSpeed).toBeGreaterThan(55); // at least one genuine straight

    // Corners must be slower than straights
    const cornerSpeeds: number[] = [];
    const straightSpeeds: number[] = [];
    for (const p of line.points) {
      if (p.curvature > 0.02) cornerSpeeds.push(p.targetSpeed);
      if (p.curvature < 0.003) straightSpeeds.push(p.targetSpeed);
    }
    expect(cornerSpeeds.length).toBeGreaterThan(0);
    expect(straightSpeeds.length).toBeGreaterThan(0);
    expect(Math.max(...cornerSpeeds)).toBeLessThan(Math.min(...straightSpeeds));

    // Braking envelope: each point must be reachable from the previous one
    const ds = line.totalLength / n;
    const maxBrakingDecel = 11.0; // m/s^2 upper bound (Sports ~9.6 m/s^2 usable)
    for (let i = 0; i < n; i++) {
      const v = speeds[i];
      const vNext = speeds[(i + 1) % n];
      expect(v * v).toBeLessThanOrEqual(vNext * vNext + 2 * maxBrakingDecel * ds + 1e-3);
    }
  });

  it('samples smoothly at arbitrary distances and wraps around the lap', () => {
    // NOTE: getPointAtDistance returns a reused scratch object, so copy values before the next call.
    expect(line.getPointAtDistance(0).position.distanceTo(line.points[0].position)).toBeLessThan(0.01);
    const step = 2.0;
    const fiveAhead = line.getPointAtDistance(5).position.clone();
    const fiveBehindFromWrap = line.getPointAtDistance(line.totalLength + 5).position.clone();
    const fiveBehind = line.getPointAtDistance(-5).position.clone();
    const nearEnd = line.getPointAtDistance(line.totalLength - 5).position.clone();
    expect(fiveBehindFromWrap.distanceTo(fiveAhead)).toBeLessThan(0.01);
    expect(fiveBehind.distanceTo(nearEnd)).toBeLessThan(0.01);

    let prev = line.getPointAtDistance(0).position.clone();
    for (let d = step; d <= line.totalLength * 2; d += step) {
      const p = line.getPointAtDistance(d);
      const jump = p.position.distanceTo(prev);
      expect(jump).toBeLessThan(step * 2.5 + 1);
      expect(p.targetSpeed).toBeGreaterThanOrEqual(6.9);
      expect(p.targetSpeed).toBeLessThanOrEqual(92.1);
      prev = p.position.clone();
    }
    // After two full laps the interpolated point lands back on the start of the line
    expect(prev.distanceTo(line.points[0].position)).toBeLessThan(line.totalLength / n + 0.5);
    expect(new AIRacingLine(track.sampler).points.length).toBe(n);
  });
});
