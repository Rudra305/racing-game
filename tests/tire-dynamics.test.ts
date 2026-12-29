import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';
import { SURFACE_PROPERTIES, SurfaceType } from '../src/terrain/TerrainSurface';
import {
  combinedSlipScale,
  loadSensitivity,
  pacejkaLateralFraction,
  PACEJKA_B,
  PACEJKA_C,
  PEAK_LATERAL_MU,
  TireSystem
} from '../src/vehicles/TireSystem';
import { WheelSuspensionState } from '../src/vehicles/SuspensionSystem';
import { SPORTS_CAR_CONFIG } from '../src/vehicles/VehicleConfig';

const ASPHALT = SURFACE_PROPERTIES[SurfaceType.ASPHALT];
const DT = 1 / 60;

function makeWheels(frontLoad: number, rearLoad: number): WheelSuspensionState[] {
  const wheel = (load: number): WheelSuspensionState => ({
    displacement: 0,
    compression: 0.5,
    normalForce: load,
    velocity: 0
  });
  return [wheel(frontLoad), wheel(frontLoad), wheel(rearLoad), wheel(rearLoad)];
}

const STATIC_AXLE = (SPORTS_CAR_CONFIG.mass * 9.81) / 2;

function corners(
  tire: TireSystem,
  overrides: Partial<{
    forwardSpeed: number;
    lateralSpeed: number;
    yawRate: number;
    steerAngle: number;
    drive: number;
    brake: number;
    handbrake: boolean;
    wheels: WheelSuspensionState[];
  }> = {}
) {
  return tire.calculateTireForces(
    DT,
    overrides.forwardSpeed ?? 25,
    overrides.lateralSpeed ?? 0,
    overrides.yawRate ?? 0,
    overrides.steerAngle ?? 0,
    overrides.drive ?? 0,
    overrides.brake ?? 0,
    overrides.handbrake ?? false,
    1.0,
    overrides.wheels ?? makeWheels(STATIC_AXLE / 2, STATIC_AXLE / 2)
  );
}

describe('Tire slip curve (Pacejka magic formula)', () => {
  it('produces no force at zero slip and opposes the slip direction', () => {
    expect(Math.abs(pacejkaLateralFraction(0))).toBe(0);
    expect(pacejkaLateralFraction(0.05)).toBeLessThan(0);
    expect(pacejkaLateralFraction(-0.05)).toBeGreaterThan(0);
    expect(pacejkaLateralFraction(0.05)).toBeCloseTo(-pacejkaLateralFraction(-0.05), 10);
  });

  it('builds grip up to a peak near 9–10° of slip and then falls off gently', () => {
    const peakSlip = Math.tan(Math.PI / (2 * PACEJKA_C)) / PACEJKA_B;
    expect((peakSlip * 180) / Math.PI).toBeGreaterThan(8);
    expect((peakSlip * 180) / Math.PI).toBeLessThan(11);

    const peak = Math.abs(pacejkaLateralFraction(peakSlip));
    expect(peak).toBeCloseTo(1, 2);

    // Strictly rising before the peak
    let previous = 0;
    for (let deg = 1; deg <= (peakSlip * 180) / Math.PI; deg += 1) {
      const value = Math.abs(pacejkaLateralFraction((deg * Math.PI) / 180));
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }

    // Past the peak the tire loses only a moderate share of its grip, so slides stay catchable
    const past = Math.abs(pacejkaLateralFraction((30 * Math.PI) / 180));
    expect(past).toBeLessThan(peak);
    expect(past).toBeGreaterThan(peak * 0.8);
  });

  it('saturates at the friction ceiling for large slip angles', () => {
    const thirtyDeg = Math.abs(pacejkaLateralFraction((30 * Math.PI) / 180));
    const sixtyDeg = Math.abs(pacejkaLateralFraction((60 * Math.PI) / 180));
    expect(sixtyDeg).toBeCloseTo(thirtyDeg, 1);
  });
});

describe('Combined slip and load sensitivity', () => {
  it('keeps full lateral grip when no longitudinal force is used', () => {
    expect(combinedSlipScale(0)).toBe(1);
  });

  it('trades lateral grip for longitudinal force and bottoms out at half grip under lock-up', () => {
    expect(combinedSlipScale(0.5)).toBeLessThan(1);
    expect(combinedSlipScale(0.8)).toBeLessThan(combinedSlipScale(0.5));
    expect(combinedSlipScale(1)).toBeCloseTo(0.5, 5);
    expect(combinedSlipScale(-0.8)).toBeCloseTo(combinedSlipScale(0.8), 10);
    // Over-demand is clamped
    expect(combinedSlipScale(2.5)).toBeCloseTo(combinedSlipScale(1), 10);
  });

  it('loses a little grip as axle load rises above static and is bounded', () => {
    expect(loadSensitivity(STATIC_AXLE, STATIC_AXLE)).toBe(1);
    expect(loadSensitivity(STATIC_AXLE * 1.5, STATIC_AXLE)).toBeLessThan(1);
    expect(loadSensitivity(STATIC_AXLE * 0.6, STATIC_AXLE)).toBeGreaterThan(1);
    // Clamped both ways
    expect(loadSensitivity(STATIC_AXLE * 10, STATIC_AXLE)).toBeGreaterThanOrEqual(0.85);
    expect(loadSensitivity(STATIC_AXLE * 0.05, STATIC_AXLE)).toBeLessThanOrEqual(1.08);
  });
});

describe('TireSystem — per-axle slip forces', () => {
  it('is at rest with no forces when nothing is slipping', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const forces = corners(tire);
    expect(forces.lateralForce).toBeCloseTo(0, 6);
    expect(forces.yawMoment).toBeCloseTo(0, 6);
    expect(forces.frontSlipAngle).toBeCloseTo(0, 6);
    expect(forces.rearSlipAngle).toBeCloseTo(0, 6);
  });

  it('turns a steering angle into a slip angle and a yaw moment in the steer direction', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const forces = corners(tire, { steerAngle: 0.06 });
    // Positive steer → front tire points right → negative slip → positive (rightward) force
    expect(forces.frontSlipAngle).toBeLessThan(0);
    expect(forces.lateralForce).toBeGreaterThan(0);
    expect(forces.yawMoment).toBeGreaterThan(0);
  });

  it('damps an existing yaw rate when the wheel is straight (self-stabilising)', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const forces = corners(tire, { yawRate: 0.3 });
    expect(forces.yawMoment * 0.3).toBeLessThan(0);
  });

  it('reverses the steering contribution when driving backwards', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const forward = corners(tire, { forwardSpeed: 12, steerAngle: 0.1 });
    const reverse = corners(tire, { forwardSpeed: -12, steerAngle: 0.1 });
    expect(forward.frontSlipAngle).toBeLessThan(0);
    expect(reverse.frontSlipAngle).toBeGreaterThan(0);
    expect(Math.sign(reverse.yawMoment)).toBe(-Math.sign(forward.yawMoment));
  });

  it('caps lateral force at the friction ceiling (peak mu × axle load)', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const axleLoad = STATIC_AXLE;
    const wheels = makeWheels(axleLoad / 2, axleLoad / 2);
    // Sliding hard sideways: both axles fully saturated
    const forces = corners(tire, { forwardSpeed: 20, lateralSpeed: 16, wheels });
    const capacity = 2 * axleLoad * PEAK_LATERAL_MU * loadSensitivity(axleLoad, STATIC_AXLE);
    expect(Math.abs(forces.lateralForce)).toBeLessThanOrEqual(capacity * 1.001);
    expect(Math.abs(forces.lateralForce)).toBeGreaterThan(capacity * 0.55);
  });

  it('puts more force on the axle carrying more load (weight transfer / downforce)', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const even = corners(tire, { steerAngle: 0.08 });
    const frontLoaded = corners(tire, {
      steerAngle: 0.08,
      wheels: makeWheels(STATIC_AXLE * 0.65, STATIC_AXLE * 0.35)
    });
    // Front carries more load → stronger front force → larger (more positive) yaw moment
    expect(frontLoaded.yawMoment).toBeGreaterThan(even.yawMoment);
    expect(frontLoaded.lateralForce).toBeGreaterThan(0);
  });

  it('loses lateral grip under hard braking (combined slip)', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const cornering = corners(tire, { steerAngle: 0.08 });
    const braking = corners(tire, { steerAngle: 0.08, brake: 1 });
    expect(Math.abs(braking.lateralForce)).toBeLessThan(Math.abs(cornering.lateralForce));
    expect(braking.totalBrakeForce).toBeGreaterThan(0);
  });

  it('loses less lateral grip from full throttle than from full brakes', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    // Sideslip loads both axles equally so drive (rear-only, RWD) and brakes (both axles) differ
    const slide = { steerAngle: 0, lateralSpeed: 3 };
    const cornering = Math.abs(corners(tire, slide).lateralForce);
    const braking = Math.abs(corners(tire, { ...slide, brake: 1 }).lateralForce);
    const powering = Math.abs(corners(tire, { ...slide, drive: 1e6 }).lateralForce);
    expect(powering).toBeLessThan(cornering);
    expect(powering).toBeGreaterThan(braking);
  });

  it('clamps drive force to traction and lets the handbrake unlock the rear axle', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const driven = corners(tire, { drive: 1e6 });
    const expectedTraction = SPORTS_CAR_CONFIG.mass * 9.81 * (SPORTS_CAR_CONFIG.handling.baseGrip / 26) * 1.18 * 0.65;
    expect(driven.totalDriveForce).toBeGreaterThan(expectedTraction * 0.95);
    expect(driven.totalDriveForce).toBeLessThan(expectedTraction * 1.05);

    const turning = corners(tire, { forwardSpeed: 25, yawRate: 0.3, steerAngle: 0.15 });
    const drifting = corners(tire, { forwardSpeed: 25, yawRate: 0.3, steerAngle: 0.15, handbrake: true });
    // Rear axle unloads laterally → the front dominates → yaw moment grows in the turn direction
    expect(drifting.yawMoment).toBeGreaterThan(turning.yawMoment);
    expect(drifting.totalBrakeForce).toBeGreaterThan(0);
  });

  it('produces no forces when the wheels are off the ground', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const forces = corners(tire, {
      forwardSpeed: 30,
      steerAngle: 0.2,
      drive: 1e6,
      brake: 1,
      wheels: makeWheels(0, 0)
    });
    expect(forces.totalDriveForce).toBe(0);
    expect(forces.totalBrakeForce).toBe(0);
    expect(forces.lateralForce).toBeCloseTo(0, 6);
    expect(forces.yawMoment).toBeCloseTo(0, 6);
  });

  it('fades tire forces to zero at a standstill so the car cannot spin on the spot', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const parked = corners(tire, { forwardSpeed: 0, steerAngle: 0.4 });
    expect(Math.abs(parked.lateralForce)).toBeLessThan(1);
    expect(Math.abs(parked.yawMoment)).toBeLessThan(50);

    const creeping = corners(tire, { forwardSpeed: 0.5, steerAngle: 0.4 });
    const rolling = corners(tire, { forwardSpeed: 12, steerAngle: 0.4 });
    expect(Math.abs(creeping.lateralForce)).toBeLessThan(Math.abs(rolling.lateralForce) * 0.5);
  });

  it('scales tire forces with the surface grip', () => {
    const tire = new TireSystem(SPORTS_CAR_CONFIG);
    const asphalt = corners(tire, { steerAngle: 0.1 });
    const wet = tire.calculateTireForces(
      DT,
      25,
      0,
      0,
      0.1,
      0,
      0,
      false,
      ASPHALT.grip * 0.6,
      makeWheels(STATIC_AXLE / 2, STATIC_AXLE / 2)
    );
    expect(Math.abs(wet.lateralForce)).toBeLessThan(Math.abs(asphalt.lateralForce));
  });
});

describe('VehiclePhysics — slip-angle dynamics', () => {
  function flatCar() {
    const physics = new VehiclePhysics(SPORTS_CAR_CONFIG);
    physics.setSpawn(new THREE.Vector3(0, 0, 0), 0);
    return physics;
  }

  function stepFlat(physics: VehiclePhysics, throttle: number, brake: number, steer: number, handbrake = false) {
    physics.setGroundMetrics(0, 0, 0, ASPHALT, false, 0);
    physics.setInputs(throttle, brake, steer, handbrake);
    physics.step(DT);
  }

  it('settles into a stable, grip-limited corner instead of spinning out', () => {
    const physics = flatCar();
    physics.forwardSpeed = 30;
    let maxLatG = 0;
    for (let i = 0; i < Math.round(4 / DT); i++) {
      stepFlat(physics, 0.35, 0, 0.7);
      maxLatG = Math.max(maxLatG, Math.abs(physics.lateralG));
    }
    expect(Number.isFinite(physics.yawRate)).toBe(true);
    expect(Math.abs(physics.yawRate)).toBeLessThan(1.5);
    expect(physics.tireSystem.driftAngle).toBeLessThan(12);
    expect(maxLatG).toBeGreaterThan(0.4);
    expect(maxLatG).toBeLessThan(PEAK_LATERAL_MU * 1.15);
  });

  it('recovers straight-line stability after the wheel is released', () => {
    const physics = flatCar();
    physics.forwardSpeed = 28;
    for (let i = 0; i < Math.round(1.5 / DT); i++) {
      stepFlat(physics, 0.3, 0, 0.45);
    }
    for (let i = 0; i < Math.round(4 / DT); i++) {
      stepFlat(physics, 0.3, 0, 0);
    }
    expect(Math.abs(physics.yawRate)).toBeLessThan(0.05);
    expect(Math.abs(physics.lateralSpeed)).toBeLessThan(0.4);
    expect(physics.tireSystem.driftAngle).toBeLessThan(1.5);
  });

  it('cannot rotate or slide while stationary even at full steering lock', () => {
    const physics = flatCar();
    for (let i = 0; i < 90; i++) {
      stepFlat(physics, 0, 0, 1);
    }
    expect(Math.abs(physics.heading)).toBeLessThan(0.01);
    expect(Math.abs(physics.lateralSpeed)).toBeLessThan(0.05);
    expect(Math.abs(physics.yawRate)).toBeLessThan(0.05);
  });

  it('won’t let a slide snowball into a spin when caught off guard', () => {
    const physics = flatCar();
    physics.forwardSpeed = 30;
    // Kick the car into a big slide, then hold a neutral wheel: it should recover, not spin
    physics.lateralSpeed = 9;
    physics.yawRate = 0.9;
    const startDrift = (Math.atan2(physics.lateralSpeed, physics.forwardSpeed) * 180) / Math.PI;
    let maxDrift = startDrift;
    for (let i = 0; i < Math.round(2.5 / DT); i++) {
      stepFlat(physics, 0.15, 0, 0);
      maxDrift = Math.max(maxDrift, physics.tireSystem.driftAngle);
    }
    expect(maxDrift).toBeLessThan(startDrift + 12);
    expect(physics.tireSystem.driftAngle).toBeLessThan(startDrift * 0.6);
    expect(Math.abs(physics.yawRate)).toBeLessThan(1.0);
    expect(physics.forwardSpeed).toBeGreaterThan(15);
  });

  it('washes out under hard braking (brakes share the tires’ friction circle)', () => {
    const coasting = flatCar();
    const braking = flatCar();
    coasting.forwardSpeed = 40;
    braking.forwardSpeed = 40;
    let coastLatG = 0;
    let brakeLatG = 0;
    for (let i = 0; i < Math.round(0.7 / DT); i++) {
      stepFlat(coasting, 0.2, 0, 0.5);
      stepFlat(braking, 0.2, 1, 0.5);
      coastLatG = Math.max(coastLatG, Math.abs(coasting.lateralG));
      brakeLatG = Math.max(brakeLatG, Math.abs(braking.lateralG));
    }
    // Same steering, but the braking car has less grip left for turning
    expect(brakeLatG).toBeLessThan(coastLatG * 0.8);
    expect(braking.forwardSpeed).toBeLessThan(coasting.forwardSpeed);
  });
});
