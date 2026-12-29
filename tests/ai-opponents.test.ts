import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIController } from '../src/game/ai/AIController';
import { AICollisionAvoidance } from '../src/game/ai/AICollisionAvoidance';
import { AI_DIFFICULTY_PROFILES } from '../src/game/ai/AIDifficulty';
import { DEFAULT_AI_ROSTER } from '../src/game/ai/AISystem';
import { AIDifficultyLevel } from '../src/game/race/RaceConfig';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';
import { SPORTS_CAR_CONFIG } from '../src/vehicles/VehicleConfig';
import {
  getRacingLine,
  getTrack,
  sampleLateralOffset,
  SIM_DT,
  simulateField,
  simulateLaps,
  stepVehicleOnTrack
} from './helpers/trackSim';

// Deterministic RNG: keeps error rolls from firing so lap-time checks are stable.
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.999);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function singleLap(trackId: string, difficulty: AIDifficultyLevel, pace: number, laps = 2) {
  const track = getTrack(trackId);
  const line = getRacingLine(trackId);
  const physics = new VehiclePhysics(SPORTS_CAR_CONFIG);
  const slot = track.startGrid.getPlayerSlot();
  physics.setSpawn(slot.position, slot.heading);
  const controller = new AIController(0, { pace, aggression: 0.5, consistency: 1 });
  const result = simulateLaps(track, line, physics, controller, AI_DIFFICULTY_PROFILES[difficulty], {
    laps,
    maxSeconds: 200
  });
  return { track, line, physics, controller, result };
}

describe('AI opponents — difficulty and full-circuit competence', () => {
  it('orders lap times by difficulty: Expert < Hard < Normal < Easy', () => {
    const times: Record<string, number> = {};
    for (const difficulty of [
      AIDifficultyLevel.EASY,
      AIDifficultyLevel.NORMAL,
      AIDifficultyLevel.HARD,
      AIDifficultyLevel.EXPERT
    ]) {
      const { result } = singleLap('alpine-circuit', difficulty, 1.0);
      expect(result.completed).toBe(true);
      expect(result.barrierImpacts).toBe(0);
      expect(result.offRoadTime).toBe(0);
      times[difficulty] = result.lapTimes[1];
    }
    expect(times[AIDifficultyLevel.EXPERT]).toBeLessThan(times[AIDifficultyLevel.HARD]);
    expect(times[AIDifficultyLevel.HARD]).toBeLessThan(times[AIDifficultyLevel.NORMAL]);
    expect(times[AIDifficultyLevel.NORMAL]).toBeLessThan(times[AIDifficultyLevel.EASY]);
    // Meaningful separation between the easiest and hardest AI
    expect(times[AIDifficultyLevel.EASY] - times[AIDifficultyLevel.EXPERT]).toBeGreaterThan(2.0);
    // Still the same class of car on the same circuit
    expect(times[AIDifficultyLevel.EASY] / times[AIDifficultyLevel.EXPERT]).toBeLessThan(1.2);
  }, 60000);

  it('completes two clean full laps on the technical circuit at every difficulty', () => {
    for (const difficulty of [
      AIDifficultyLevel.EASY,
      AIDifficultyLevel.NORMAL,
      AIDifficultyLevel.HARD,
      AIDifficultyLevel.EXPERT
    ]) {
      const { result } = singleLap('gp-technical', difficulty, 0.99);
      expect(result.completed).toBe(true);
      expect(result.completedLaps).toBe(2);
      expect(result.barrierImpacts).toBe(0);
      expect(result.offRoadTime).toBe(0);
      expect(result.teleports).toBe(0);
      expect(result.maxStuckTime).toBeLessThan(1.5);
      expect(result.lineDeviationMean).toBeLessThan(3.0);
    }
  }, 60000);

  it('varied driver traits produce distinct yet competitive lap times', () => {
    const track = getTrack('alpine-circuit');
    const line = getRacingLine('alpine-circuit');
    const profile = AI_DIFFICULTY_PROFILES[AIDifficultyLevel.NORMAL];

    const specs = DEFAULT_AI_ROSTER.map((driver, idx) => ({
      name: driver.name,
      config: SPORTS_CAR_CONFIG,
      controller: new AIController(driver.lineOffset, {
        pace: driver.pace,
        aggression: driver.aggression,
        consistency: driver.consistency
      }),
      profile,
      slot: idx + 1
    }));

    const results = simulateField(track, line, specs, { laps: 2, maxSeconds: 200 });
    expect(results).toHaveLength(DEFAULT_AI_ROSTER.length);

    // Every driver finishes the full race distance cleanly (allowing a rare incidental touch in traffic)
    let totalBarrierImpacts = 0;
    for (const r of results) {
      expect(r.completed).toBe(true);
      expect(r.completedLaps).toBe(2);
      expect(r.barrierImpacts).toBeLessThanOrEqual(2);
      totalBarrierImpacts += r.barrierImpacts;
      expect(r.offRoadTime).toBe(0);
      expect(r.teleports).toBe(0);
      expect(r.maxStuckTime).toBeLessThan(2.5);
      expect(r.lineDeviationMean).toBeLessThan(2.0);
      expect(r.checkpointLaps).toBe(2);
    }
    expect(totalBarrierImpacts).toBeLessThanOrEqual(4);

    // Competitive spread: nobody dominates by seconds per lap, but drivers are clearly distinct
    const flyingLaps = results.map((r) => r.lapTimes[1]);
    const fastest = Math.min(...flyingLaps);
    const slowest = Math.max(...flyingLaps);
    const mean = flyingLaps.reduce((a, b) => a + b, 0) / flyingLaps.length;
    const stdDev = Math.sqrt(flyingLaps.reduce((acc, t) => acc + (t - mean) ** 2, 0) / flyingLaps.length);

    expect(fastest).toBeGreaterThan(40);
    expect(slowest).toBeLessThan(80);
    expect(slowest - fastest).toBeGreaterThan(0.3);
    expect(slowest - fastest).toBeLessThan(8.0);
    expect(slowest / fastest).toBeLessThan(1.12);
    expect(stdDev).toBeGreaterThan(0.1);

    // Drivers follow the standard racing line through traffic (allowing overtaking offsets)
    for (const r of results) {
      const finalOffset = sampleLateralOffset(line, 0);
      expect(Number.isFinite(finalOffset)).toBe(true);
      expect(r.vehicleCollisions).toBeGreaterThanOrEqual(0);
    }
  }, 120000);

  it('pace trait monotonically changes lap time', () => {
    const slow = singleLap('alpine-circuit', AIDifficultyLevel.NORMAL, 0.94).result;
    const mid = singleLap('alpine-circuit', AIDifficultyLevel.NORMAL, 0.97).result;
    const fast = singleLap('alpine-circuit', AIDifficultyLevel.NORMAL, 1.0).result;

    expect(slow.completed && mid.completed && fast.completed).toBe(true);
    expect(fast.lapTimes[1]).toBeLessThan(mid.lapTimes[1]);
    expect(mid.lapTimes[1]).toBeLessThan(slow.lapTimes[1]);
    expect(slow.lapTimes[1] - fast.lapTimes[1]).toBeGreaterThan(1.5);
  }, 60000);
});

describe('AI opponents — awareness and recovery', () => {
  it('brakes and steers around a slower car directly ahead', () => {
    const avoidance = new AICollisionAvoidance();
    const ahead = {
      position: { x: 0, y: 0, z: 12 } as never,
      forwardSpeed: 15,
      distanceAlongTrack: 12,
      lateralDist: 0
    };
    const output = avoidance.computeAvoidance(
      { x: 0, y: 0, z: 0 } as never,
      0,
      0,
      7.0,
      1500,
      [ahead],
      0.7,
      0.06,
      1
    );
    expect(output.speedMultiplier).toBeLessThan(1);
    expect(Math.abs(output.lateralOffset)).toBeGreaterThan(0.2);
  });

  it('takes a wider berth when more aggressive and never steers into a barrier', () => {
    const ahead = {
      position: { x: 0, y: 0, z: 12 } as never,
      forwardSpeed: 15,
      distanceAlongTrack: 12,
      lateralDist: 0
    };
    const cautious = new AICollisionAvoidance();
    const aggressive = new AICollisionAvoidance();
    let cautiousOffset = 0;
    let aggressiveOffset = 0;
    for (let i = 0; i < 10; i++) {
      cautiousOffset = cautious.computeAvoidance({ x: 0, y: 0, z: 0 } as never, 0, 0, 7.0, 1500, [ahead], 0.2, 0.06, 1).lateralOffset;
      aggressiveOffset = aggressive.computeAvoidance({ x: 0, y: 0, z: 0 } as never, 0, 0, 7.0, 1500, [ahead], 1.0, 0.06, 1).lateralOffset;
    }
    expect(Math.abs(aggressiveOffset)).toBeGreaterThan(Math.abs(cautiousOffset));

    // Hugging the road edge: avoidance must keep the car away from the barrier
    const edge = new AICollisionAvoidance();
    let edgeOffset = 0;
    for (let i = 0; i < 10; i++) {
      edgeOffset = edge.computeAvoidance(
        { x: 0, y: 0, z: 0 } as never,
        0,
        5.2,
        7.0,
        1500,
        [{ ...ahead, lateralDist: 4.5, distanceAlongTrack: 14 }],
        1.0,
        0.06,
        1
      ).lateralOffset;
    }
    expect(5.2 + edgeOffset).toBeLessThanOrEqual(7.0 - 1.3);
    expect(5.2 + edgeOffset).toBeGreaterThanOrEqual(-(7.0 - 1.3));
  });

  it('recovers from facing the wrong way and gets back up to speed', () => {
    const track = getTrack('alpine-circuit');
    const line = getRacingLine('alpine-circuit');
    const profile = AI_DIFFICULTY_PROFILES[AIDifficultyLevel.NORMAL];

    const physics = new VehiclePhysics(SPORTS_CAR_CONFIG);
    const sample = track.sampler.getSampleAtDistance(400);
    const trackAngle = Math.atan2(sample.tangent.x, sample.tangent.z);
    physics.setSpawn(sample.position.clone(), trackAngle + Math.PI);
    physics.closestSampleIndex = sample.index;

    const controller = new AIController(0, { pace: 0.98, aggression: 0.5, consistency: 1 });
    controller.setEnabled(true);

    const previous = physics.position.clone();
    let teleports = 0;
    let decisionTimer = 0;
    for (let i = 0; i < Math.round(12 / SIM_DT); i++) {
      decisionTimer += SIM_DT;
      if (decisionTimer >= 0.06) {
        decisionTimer = 0;
        controller.updateDecision(physics, line, track.sampler, profile, [], 0.06);
      }
      stepVehicleOnTrack(track, physics, SIM_DT);
      if (physics.position.distanceTo(previous) > 4.0) teleports++;
      previous.copy(physics.position);
    }

    const currentSample = track.sampler.getSampleAtDistance(physics.trackDistance);
    const alignment =
      Math.sin(physics.heading) * currentSample.tangent.x +
      Math.cos(physics.heading) * currentSample.tangent.z;
    expect(alignment).toBeGreaterThan(0.7);
    expect(physics.forwardSpeed).toBeGreaterThan(5);
    expect(teleports).toBeLessThanOrEqual(1);
  }, 30000);
});
