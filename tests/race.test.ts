import { describe, expect, it } from 'vitest';
import { RaceTimer } from '../src/game/race/RaceTimer';
import { LapManager } from '../src/game/race/LapManager';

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
