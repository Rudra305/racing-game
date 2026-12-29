import { describe, expect, it } from 'vitest';
import { Drivetrain } from '../src/vehicles/Drivetrain';
import { VEHICLE_PRESETS } from '../src/vehicles/VehicleConfig';

const config = VEHICLE_PRESETS['Sports'];
const dt = 1 / 60;

function maxWheelSpeedForGear(gear: number): number {
  const trans = config.transmission;
  return (trans.shiftUpRPM * 2 * Math.PI * config.dimensions.wheelRadius) /
    (60 * trans.gearRatios[gear - 1] * trans.finalDrive);
}

describe('Drivetrain', () => {
  it('starts in first gear at idle RPM', () => {
    const drivetrain = new Drivetrain(config);
    expect(drivetrain.gearDisplay).toBe('1');
    expect(drivetrain.currentGear).toBe(1);
    expect(drivetrain.currentRPM).toBe(config.engine.idleRPM);
    expect(drivetrain.rpmRatio).toBe(0);
  });

  it('delivers drive force under throttle and coasts when off throttle', () => {
    const drivetrain = new Drivetrain(config);
    const force = drivetrain.update(dt, 1.0, 0);
    expect(force).toBeGreaterThan(0);

    const coasting = new Drivetrain(config);
    expect(coasting.update(dt, 0, 20)).toBe(0);
  });

  it('upshifts under sustained throttle once the engine reaches shift RPM', () => {
    const drivetrain = new Drivetrain(config);
    const shifts: Array<[number, number, boolean]> = [];
    drivetrain.onShift = (from, to, isUpshift) => shifts.push([from, to, isUpshift]);

    const speed = maxWheelSpeedForGear(1) * 1.05;
    for (let i = 0; i < 240 && drivetrain.currentGear === 1; i++) {
      drivetrain.update(dt, 1.0, speed);
    }

    expect(drivetrain.currentGear).toBe(2);
    expect(shifts[0]).toEqual([1, 2, true]);
    expect(drivetrain.isShifting).toBe(true);
    expect(drivetrain.gearDisplay).toBe('2');

    // Clutch is open while shifting, so no drive force is delivered
    expect(drivetrain.update(dt, 1.0, speed)).toBe(0);
  });

  it('never exceeds max RPM (rev limiter ceiling)', () => {
    const drivetrain = new Drivetrain(config);
    const hugeSpeed = maxWheelSpeedForGear(1) * 10;
    for (let i = 0; i < 120; i++) {
      drivetrain.update(dt, 1.0, hugeSpeed);
      expect(drivetrain.currentRPM).toBeLessThanOrEqual(config.engine.maxRPM);
    }
  });

  it('engages reverse and resets back to first gear', () => {
    const drivetrain = new Drivetrain(config);
    drivetrain.setReverse(true);
    expect(drivetrain.currentGear).toBe(-1);
    expect(drivetrain.gearDisplay).toBe('R');

    drivetrain.setReverse(false);
    expect(drivetrain.currentGear).toBe(1);

    drivetrain.setReverse(true);
    drivetrain.reset();
    expect(drivetrain.currentGear).toBe(1);
    expect(drivetrain.currentRPM).toBe(config.engine.idleRPM);
    expect(drivetrain.isShifting).toBe(false);
  });
});
