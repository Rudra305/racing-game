import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RaceTimer } from '../src/game/race/RaceTimer';
import { LapManager } from '../src/game/race/LapManager';
import { CheckpointManager } from '../src/game/race/CheckpointManager';
import { Checkpoint } from '../src/tracks/Checkpoint';

function makeCheckpoints(count: number, spacing: number): Checkpoint[] {
  const cps: Checkpoint[] = [];
  for (let i = 0; i < count; i++) {
    cps.push(
      new Checkpoint({
        index: i,
        distance: i * spacing,
        position: new THREE.Vector3(0, 0, i * spacing),
        tangent: new THREE.Vector3(0, 0, 1),
        normal: new THREE.Vector3(1, 0, 0),
        width: 14
      })
    );
  }
  return cps;
}

describe('CheckpointManager', () => {
  it('validates checkpoints in order and completes a lap at the finish line', () => {
    const manager = new CheckpointManager(makeCheckpoints(4, 100)); // gates at z = 0, 100, 200, 300
    const at = (z: number) => new THREE.Vector3(0, 0, z);

    // Sitting on the start line at spawn does not count (next gate is #1)
    expect(manager.updateVehiclePosition(at(1)).valid).toBe(false);
    expect(manager.nextCheckpoint).toBe(1);

    // Out-of-order gate does not register
    expect(manager.updateVehiclePosition(at(200)).valid).toBe(false);

    // In-order progression
    expect(manager.updateVehiclePosition(at(100))).toMatchObject({ valid: true, checkpointIndex: 1, isLapCompletion: false });
    // Lingering on the same gate cannot re-trigger it
    expect(manager.updateVehiclePosition(at(102)).valid).toBe(false);
    expect(manager.updateVehiclePosition(at(200))).toMatchObject({ valid: true, checkpointIndex: 2 });
    // Driving backwards to an already visited gate does not advance anything
    expect(manager.updateVehiclePosition(at(100)).valid).toBe(false);
    expect(manager.updateVehiclePosition(at(300))).toMatchObject({ valid: true, checkpointIndex: 3 });

    // Crossing the finish line now completes the lap
    expect(manager.updateVehiclePosition(at(0))).toMatchObject({
      valid: true,
      checkpointIndex: 0,
      isLapCompletion: true
    });
    expect(manager.currentCheckpoint).toBe(0);
    expect(manager.nextCheckpoint).toBe(1);

    // The next lap must start with gate #1 again
    expect(manager.updateVehiclePosition(at(100))).toMatchObject({ valid: true, checkpointIndex: 1 });
  });

  it('ignores off-track passes of the next gate', () => {
    const manager = new CheckpointManager(makeCheckpoints(3, 100));
    // Far outside the gate width (width 14 → limit 10.5)
    expect(manager.updateVehiclePosition(new THREE.Vector3(11.5, 0, 100)).valid).toBe(false);
    expect(manager.updateVehiclePosition(new THREE.Vector3(0, 0, 100)).valid).toBe(true);
  });
});

describe('RaceTimer', () => {
  it('formats seconds as mm:ss.mmm with zero padding', () => {
    expect(RaceTimer.formatTime(0)).toBe('00:00.000');
    expect(RaceTimer.formatTime(75.25)).toBe('01:15.250');
    expect(RaceTimer.formatTime(9.005)).toBe('00:09.005');
  });

  it('returns the zero time for invalid or negative input', () => {
    expect(RaceTimer.formatTime(-5)).toBe('00:00.000');
    expect(RaceTimer.formatTime(Number.POSITIVE_INFINITY)).toBe('00:00.000');
  });

  it('only advances while running', () => {
    const timer = new RaceTimer();
    timer.update(1);
    expect(timer.raceTime).toBe(0);

    timer.start();
    timer.update(0.5);
    timer.update(0.25);
    expect(timer.raceTime).toBeCloseTo(0.75);
    expect(timer.currentLapTime).toBeCloseTo(0.75);

    timer.stop();
    timer.update(1);
    expect(timer.raceTime).toBeCloseTo(0.75);
  });

  it('tracks the best lap and resets the current lap clock', () => {
    const timer = new RaceTimer();
    timer.start();
    timer.update(60);
    expect(timer.onLapCompleted()).toBeCloseTo(60);
    expect(timer.bestLapTime).toBeCloseTo(60);
    expect(timer.currentLapTime).toBe(0);

    timer.update(58.5);
    timer.onLapCompleted();
    expect(timer.bestLapTime).toBeCloseTo(58.5);

    timer.update(61);
    timer.onLapCompleted();
    expect(timer.bestLapTime).toBeCloseTo(58.5);
  });
});

describe('LapManager', () => {
  it('counts laps and finishes on the final lap', () => {
    const laps = new LapManager(3);

    expect(laps.recordLap(60)).toBe(false);
    expect(laps.currentLap).toBe(2);
    expect(laps.lastLapTime).toBe(60);

    expect(laps.recordLap(58.5)).toBe(false);
    expect(laps.currentLap).toBe(3);
    expect(laps.bestLapTime).toBe(58.5);

    expect(laps.recordLap(59.9)).toBe(true);
    expect(laps.isFinished).toBe(true);
    expect(laps.lapTimes).toEqual([60, 58.5, 59.9]);
    expect(laps.bestLapTime).toBe(58.5);
  });

  it('resets back to lap one', () => {
    const laps = new LapManager(2);
    laps.recordLap(60);
    laps.recordLap(61);

    laps.reset();

    expect(laps.currentLap).toBe(1);
    expect(laps.lapTimes).toEqual([]);
    expect(laps.bestLapTime).toBe(0);
    expect(laps.isFinished).toBe(false);
  });
});
