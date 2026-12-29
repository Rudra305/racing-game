import { describe, expect, it } from 'vitest';
import { AIController } from '../src/game/ai/AIController';
import { AI_DIFFICULTY_PROFILES } from '../src/game/ai/AIDifficulty';
import { AIDifficultyLevel } from '../src/game/race/RaceConfig';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';
import {
  FORMULA_CONFIG,
  RALLY_CONFIG,
  SPORTS_CAR_CONFIG,
  SUPERCAR_CONFIG,
  VehicleConfig
} from '../src/vehicles/VehicleConfig';
import { getRacingLine, getTrack, simulateLaps, TRACK_DEFINITIONS } from './helpers/trackSim';

const VEHICLES: Record<string, VehicleConfig> = {
  sports: SPORTS_CAR_CONFIG,
  supercar: SUPERCAR_CONFIG,
  rally: RALLY_CONFIG,
  formula: FORMULA_CONFIG
};

const NORMAL = AI_DIFFICULTY_PROFILES[AIDifficultyLevel.NORMAL];
const STABLE_TRAITS = { pace: 0.98, aggression: 0.5, consistency: 1 };

function driveFullLaps(trackId: string, config: VehicleConfig, laps = 2) {
  const track = getTrack(trackId);
  const line = getRacingLine(trackId);
  const physics = new VehiclePhysics(config);
  const slot = track.startGrid.getPlayerSlot();
  physics.setSpawn(slot.position, slot.heading);
  const controller = new AIController(0, STABLE_TRAITS);
  return {
    track,
    result: simulateLaps(track, line, physics, controller, NORMAL, { laps, maxSeconds: 200 })
  };
}

describe('Complete-circuit driving physics', () => {
  describe.each(Object.keys(TRACK_DEFINITIONS))('circuit %s', (trackId) => {
    it.each(Object.keys(VEHICLES))('drives two full laps cleanly with the %s', (vehicleName) => {
      const { track, result } = driveFullLaps(trackId, VEHICLES[vehicleName]);

      // Completes the full route
      expect(result.nanDetected).toBe(false);
      expect(result.completed).toBe(true);
      expect(result.completedLaps).toBe(2);
      expect(result.lapTimes).toHaveLength(2);
      expect(result.checkpointLaps).toBe(2); // sequential gate validation agrees

      // Stays on the road and off the barriers for the entire circuit
      expect(result.barrierImpacts).toBe(0);
      expect(result.offRoadTime).toBe(0);
      expect(result.maxAbsLateral).toBeLessThanOrEqual(track.boundary.roadLimit);
      expect(result.teleports).toBe(0);
      expect(result.maxStuckTime).toBeLessThan(1.5);

      // Driving physics ranges
      expect(result.minSpeedKmh).toBeGreaterThan(15);
      expect(result.maxSpeedKmh).toBeGreaterThan(110);
      expect(result.maxSpeedKmh).toBeLessThan(320);
      expect(result.maxLateralG).toBeGreaterThan(0.5);
      expect(result.maxLateralG).toBeLessThan(4.5);

      // Realistic lap times, and the flying lap is not slower than the standing-start lap
      const [lap1, lap2] = result.lapTimes;
      expect(lap1).toBeGreaterThan(25);
      expect(lap1).toBeLessThan(110);
      expect(lap2).toBeGreaterThan(25);
      expect(lap2).toBeLessThan(95);
      expect(lap2).toBeLessThanOrEqual(lap1 + 0.5);

      // Follows the standard racing line as the reference path
      expect(result.lineDeviationMean).toBeLessThan(1.5);
      expect(result.lineDeviationMax).toBeLessThan(4.0);
    }, 60000);
  });

  it('keeps vehicle classes competitive yet ordered by performance', () => {
    for (const trackId of ['alpine-circuit', 'desert-canyon', 'gp-technical']) {
      const lapTimes: Record<string, number> = {};
      for (const [name, config] of Object.entries(VEHICLES)) {
        const { result } = driveFullLaps(trackId, config);
        expect(result.completed).toBe(true);
        lapTimes[name] = result.lapTimes[1];
      }
      // Higher-downforce / higher-grip machinery should be quicker, but the field stays tight
      expect(lapTimes.formula).toBeLessThan(lapTimes.supercar);
      expect(lapTimes.supercar).toBeLessThan(lapTimes.sports);
      expect(lapTimes.rally).toBeLessThan(lapTimes.sports);
      const fastest = Math.min(...Object.values(lapTimes));
      const slowest = Math.max(...Object.values(lapTimes));
      expect(slowest / fastest).toBeLessThan(1.3);
    }
  }, 60000);
});
