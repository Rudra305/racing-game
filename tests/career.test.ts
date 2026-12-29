import { describe, expect, it } from 'vitest';
import { AIController, DEFAULT_DRIVER_TRAITS } from '../src/game/ai/AIController';
import { AI_DIFFICULTY_PROFILES, AIDifficultyProfile } from '../src/game/ai/AIDifficulty';
import { DEFAULT_AI_ROSTER } from '../src/game/ai/AISystem';
import { AIDifficultyLevel } from '../src/game/race/RaceConfig';
import {
  CAREER_LADDER,
  countCompletedCircuits,
  getCareerDifficulty
} from '../src/progression/CareerLadder';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';
import { VehicleRegistry } from '../src/vehicles/VehicleRegistry';
import { getRacingLine, getTrack, simulateField, simulateLaps } from './helpers/trackSim';

VehicleRegistry.initialize();

// A perfect, error-free reference driver: the quickest lap any car can do here.
const PERFECT_DRIVER: AIDifficultyProfile = {
  ...AI_DIFFICULTY_PROFILES[AIDifficultyLevel.EXPERT],
  targetSpeedFactor: 1.0,
  brakingDistanceMultiplier: 0.96
};

function perfectLap(trackId: string, vehicleId: string): number {
  const track = getTrack(trackId);
  const line = getRacingLine(trackId);
  const physics = new VehiclePhysics(VehicleRegistry.getOrThrow(vehicleId).config);
  const slot = track.startGrid.getPlayerSlot();
  physics.setSpawn(slot.position, slot.heading);
  const controller = new AIController(0, { ...DEFAULT_DRIVER_TRAITS, pace: 1.0, aggression: 0.5, consistency: 1 });
  const result = simulateLaps(track, line, physics, controller, PERFECT_DRIVER, { laps: 2, maxSeconds: 200 });
  return result.lapTimes[1] ?? Infinity;
}

describe('Career ladder', () => {
  it('steps the AI difficulty up one tier per completed circuit', () => {
    const none: string[] = [];
    expect(getCareerDifficulty('alpine-circuit', none)).toBe(AIDifficultyLevel.EASY);

    for (let i = 0; i < CAREER_LADDER.length; i++) {
      const stage = CAREER_LADDER[i];
      const previouslyCompleted = CAREER_LADDER.slice(0, i).map((c) => c.trackId);
      // Entering the next circuit at its career tier
      expect(getCareerDifficulty(stage.trackId, previouslyCompleted)).toBe(stage.difficulty);
    }

    // Once all circuits are completed every circuit runs on Expert
    const all = CAREER_LADDER.map((c) => c.trackId);
    expect(countCompletedCircuits(all)).toBe(4);
    for (const stage of CAREER_LADDER) {
      expect(getCareerDifficulty(stage.trackId, all)).toBe(AIDifficultyLevel.EXPERT);
    }
  });

  it('uses only registered vehicles and a valid reference car for every stage', () => {
    expect(CAREER_LADDER.map((c) => c.trackId)).toEqual([
      'alpine-circuit',
      'desert-canyon',
      'coastal-speedway',
      'gp-technical'
    ]);
    for (const stage of CAREER_LADDER) {
      expect(VehicleRegistry.get(stage.referenceVehicleId)).toBeDefined();
      for (const id of stage.aiVehicles) {
        expect(VehicleRegistry.get(id)).toBeDefined();
      }
    }
  });

  it('keeps every stage fair: the AI field is slower than a perfect lap but close enough to race', () => {
    const margins: number[] = [];

    for (const stage of CAREER_LADDER) {
      const track = getTrack(stage.trackId);
      const line = getRacingLine(stage.trackId);
      const profile = AI_DIFFICULTY_PROFILES[stage.difficulty];

      const specs = stage.aiVehicles.map((id, i) => {
        const driver = DEFAULT_AI_ROSTER[i % DEFAULT_AI_ROSTER.length];
        return {
          name: driver.name,
          config: VehicleRegistry.getOrThrow(id).config,
          controller: new AIController(driver.lineOffset, {
            pace: driver.pace,
            aggression: driver.aggression,
            consistency: driver.consistency
          }),
          profile,
          slot: i + 1
        };
      });

      const results = simulateField(track, line, specs, { laps: 2, maxSeconds: 220 });
      for (const r of results) {
        expect(r.completed).toBe(true);
        expect(r.offRoadTime).toBe(0);
        expect(r.nanDetected).toBe(false);
      }

      const fastestAI = Math.min(...results.map((r) => r.lapTimes[1]));
      const reference = perfectLap(stage.trackId, stage.referenceVehicleId);
      const margin = fastestAI / reference;

      // Beatable with a clean lap in the tier car (the fastest AI is never quicker than a perfect lap)
      expect(margin).toBeGreaterThan(1.02);
      // But always close enough that the race is a real contest
      expect(margin).toBeLessThan(1.16);
      margins.push(margin);
    }

    // Each completed circuit tightens the margin: Easy -> Normal -> Hard -> Expert
    for (let i = 1; i < margins.length; i++) {
      expect(margins[i]).toBeLessThan(margins[i - 1]);
    }
  }, 180000);
});
