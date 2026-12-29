import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeAttackSystem } from '../src/game/timeattack/TimeAttackSystem';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';

function makeLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, String(value)); }
  } as Storage;
}

/** Minimal physics stand-in: the system only reads position, heading and trackDistance. */
function fakePhysics(trackDistance: number, x: number, z: number, heading: number): VehiclePhysics {
  return {
    position: { x, y: 0, z },
    heading,
    trackDistance
  } as unknown as VehiclePhysics;
}

function simulateLap(
  system: TimeAttackSystem,
  lapSeconds: number,
  lapLengthMeters: number,
  dt: number = 1 / 60
): void {
  // Constant-speed lap from progress 0 to lapLengthMeters
  const speed = lapLengthMeters / lapSeconds;
  let t = 0;
  while (t < lapSeconds - 1e-6) {
    const step = Math.min(dt, lapSeconds - t);
    t += step;
    const dist = speed * t;
    system.update(step, t, fakePhysics(dist, 0, dist, 0));
  }
  system.onLapCompleted(lapSeconds, fakePhysics(lapLengthMeters, 0, lapLengthMeters, 0));
}

let storage: Storage;

beforeEach(() => {
  storage = makeLocalStorageStub();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TimeAttackSystem', () => {
  it('records the fastest lap as ghost reference and computes a live delta', () => {
    const system = new TimeAttackSystem();
    system.setTrack('test-circuit', 1000, 0);
    system.reset(true);

    expect(system.referenceBest).toBe(0);

    // Baseline lap: 20 s for 1000 m
    simulateLap(system, 20, 1000);
    expect(system.referenceBest).toBeCloseTo(20, 2);

    // Slower lap (20.5 s): delta should climb toward +0.5 s by the end of the lap
    const speedSlow = 1000 / 20.5;
    let t = 0;
    let lastDelta = 0;
    while (t < 20.5 - 1e-6) {
      const step = Math.min(1 / 60, 20.5 - t);
      t += step;
      system.update(step, t, fakePhysics(speedSlow * t, 0, speedSlow * t, 0));
      if (t > 5 && system.currentDelta !== null) lastDelta = system.currentDelta;
    }
    expect(lastDelta).toBeGreaterThan(0.3);
    expect(lastDelta).toBeLessThan(0.7);

    // Slower lap must not replace the reference
    expect(system.referenceBest).toBeCloseTo(20, 2);
    system.onLapCompleted(20.5, fakePhysics(1000, 0, 1000, 0));

    // Faster lap (19.5 s): delta should be negative and the reference updates
    const speedFast = 1000 / 19.5;
    t = 0;
    lastDelta = 0;
    while (t < 19.5 - 1e-6) {
      const step = Math.min(1 / 60, 19.5 - t);
      t += step;
      system.update(step, t, fakePhysics(speedFast * t, 0, speedFast * t, 0));
      if (t > 5 && system.currentDelta !== null) lastDelta = system.currentDelta;
    }
    expect(lastDelta).toBeLessThan(-0.2);
    system.onLapCompleted(19.5, fakePhysics(1000, 0, 1000, 0));
    expect(system.referenceBest).toBeCloseTo(19.5, 2);

    system.dispose();
  });

  it('grades the best lap against bronze / silver / gold targets', () => {
    const system = new TimeAttackSystem();
    // 850 m: gold ≈ 25.0 s, silver ≈ 29.3 s, bronze ≈ 35.4 s
    system.setTrack('medal-circuit', 850, 0);

    const gold = system.buildResult(75, [25.6, 24.8, 25.1], 24.8);
    expect(gold.medal).toBe('GOLD');

    const silver = system.buildResult(58, [28.1, 28.4], 28.1);
    expect(silver.medal).toBe('SILVER');

    const bronze = system.buildResult(34, [33.5], 33.5);
    expect(bronze.medal).toBe('BRONZE');

    const none = system.buildResult(40, [40], 40);
    expect(none.medal).toBeNull();

    system.dispose();
  });

  it('flags a new personal best only when the stored PB is beaten', () => {
    const system = new TimeAttackSystem();
    system.setTrack('pb-circuit', 1000, 21);

    const slower = system.buildResult(62, [21.4, 22.1], 21.4);
    expect(slower.previousBest).toBe(21);
    expect(slower.isNewBest).toBe(false);

    const faster = system.buildResult(60, [20.1, 19.8], 19.8);
    expect(faster.isNewBest).toBe(true);

    // No stored PB yet: any completed lap is a new best
    system.setTrack('fresh-circuit', 1000, 0);
    expect(system.buildResult(40, [20], 20).isNewBest).toBe(true);

    system.dispose();
  });

  it('persists the reference lap trace and restores it for the next session', () => {
    const first = new TimeAttackSystem();
    first.setTrack('persist-circuit', 600, 0);
    first.reset(true);
    simulateLap(first, 18, 600);
    expect(first.referenceBest).toBeCloseTo(18, 2);
    first.dispose();

    expect(storage.getItem('racingGame.bestLapTrace.persist-circuit')).not.toBeNull();

    const second = new TimeAttackSystem();
    second.setTrack('persist-circuit', 600, 18);
    second.reset(true);
    expect(second.referenceBest).toBeCloseTo(18, 2);

    // A delta can be computed immediately against the restored ghost
    second.update(0.1, 0.1, fakePhysics(2, 0, 2, 0));
    second.update(0.1, 0.5, fakePhysics(16, 0, 16, 0));
    expect(second.currentDelta).not.toBeNull();
    second.dispose();
  });

  it('ignores corrupted stored traces', () => {
    storage.setItem('racingGame.bestLapTrace.bad-circuit', '{not valid json');
    const system = new TimeAttackSystem();
    system.setTrack('bad-circuit', 1000, 25);
    // Falls back to the progression personal best as the display target
    expect(system.referenceBest).toBe(25);
    system.dispose();
  });

  it('only tracks laps while active', () => {
    const system = new TimeAttackSystem();
    system.setTrack('idle-circuit', 1000, 0);
    system.reset(false);
    system.update(1 / 60, 1, fakePhysics(20, 0, 20, 0));
    system.onLapCompleted(30, fakePhysics(1000, 0, 1000, 0));
    expect(system.referenceBest).toBe(0);
    system.dispose();
  });
});
