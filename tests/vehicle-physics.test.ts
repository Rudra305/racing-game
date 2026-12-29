import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';
import {
  FORMULA_CONFIG,
  RALLY_CONFIG,
  SPORTS_CAR_CONFIG,
  SUPERCAR_CONFIG,
  VehicleConfig
} from '../src/vehicles/VehicleConfig';
import { SURFACE_PROPERTIES, SurfaceType } from '../src/terrain/TerrainSurface';
import { centerlineSteer, getTrack, SIM_DT, stepVehicleOnTrack } from './helpers/trackSim';

const track = getTrack('alpine-circuit');

const ALL_VEHICLES: Record<string, VehicleConfig> = {
  sports: SPORTS_CAR_CONFIG,
  supercar: SUPERCAR_CONFIG,
  rally: RALLY_CONFIG,
  formula: FORMULA_CONFIG
};

function spawn(config: VehicleConfig): VehiclePhysics {
  const physics = new VehiclePhysics(config);
  const slot = track.startGrid.getPlayerSlot();
  physics.setSpawn(slot.position, slot.heading);
  return physics;
}

/** Steps with pure-pursuit lane keeping toward the centreline. */
function tickLane(physics: VehiclePhysics, throttle: number, brake: number, handbrake = false): void {
  physics.setInputs(throttle, brake, centerlineSteer(track, physics), handbrake);
  stepVehicleOnTrack(track, physics, SIM_DT);
}

function accelerateTo(physics: VehiclePhysics, speedKmh: number, maxSeconds = 15) {
  const start = physics.position.clone();
  let time = 0;
  const steps = Math.round(maxSeconds / SIM_DT);
  for (let i = 0; i < steps; i++) {
    tickLane(physics, 1, 0);
    time += SIM_DT;
    if (physics.speedKmH >= speedKmh) break;
  }
  return { time, distance: physics.position.distanceTo(start) };
}

describe('VehiclePhysics — acceleration, braking, coasting', () => {
  it.each(Object.keys(ALL_VEHICLES))('accelerates 0→100 km/h in a realistic time (%s)', (name) => {
    const physics = spawn(ALL_VEHICLES[name]);
    const { time, distance } = accelerateTo(physics, 100, 12);
    expect(physics.speedKmH).toBeGreaterThanOrEqual(100);
    expect(time).toBeGreaterThan(1.8);
    expect(time).toBeLessThan(6.5);
    expect(distance).toBeLessThan(140);
    expect(physics.speedKmH).toBeLessThan(130); // no sudden jump past the target in one step

    // Continues pulling to 160 km/h
    const t160 = accelerateTo(physics, 160, 12);
    expect(physics.speedKmH).toBeGreaterThanOrEqual(160);
    expect(t160.time).toBeLessThan(10);
  });

  it('stops from 100 km/h in a realistic braking distance with strong deceleration', () => {
    const physics = spawn(SPORTS_CAR_CONFIG);
    accelerateTo(physics, 105, 12);
    physics.setInputs(0, 1, centerlineSteer(track, physics), false);

    const start = physics.position.clone();
    let peakDecel = 0;
    let stopDistance = Infinity;
    for (let i = 0; i < Math.round(8 / SIM_DT); i++) {
      physics.setInputs(0, 1, centerlineSteer(track, physics), false);
      stepVehicleOnTrack(track, physics, SIM_DT);
      peakDecel = Math.max(peakDecel, -physics.acceleration);
      if (physics.speedKmH < 2) {
        stopDistance = physics.position.distanceTo(start);
        break;
      }
    }

    expect(stopDistance).toBeGreaterThan(18);
    expect(stopDistance).toBeLessThan(65);
    expect(peakDecel).toBeGreaterThan(8.0); // > 0.8 g
    expect(peakDecel).toBeLessThan(25.0);
  });

  it('brakes at full strength even while throttle is still held', () => {
    const physics = spawn(SPORTS_CAR_CONFIG);
    accelerateTo(physics, 105, 12);
    const startSpeed = physics.speedKmH;

    let peakDecel = 0;
    for (let i = 0; i < Math.round(1.0 / SIM_DT); i++) {
      // Digital keys: accelerate frequently overlaps the braking zone
      physics.setInputs(1, 1, centerlineSteer(track, physics), false);
      stepVehicleOnTrack(track, physics, SIM_DT);
      peakDecel = Math.max(peakDecel, -physics.acceleration);
    }

    expect(peakDecel).toBeGreaterThan(8.0);
    expect(startSpeed - physics.speedKmH).toBeGreaterThan(25);
  });

  it('coasts down smoothly when throttle and brake are released', () => {
    const physics = spawn(SPORTS_CAR_CONFIG);
    accelerateTo(physics, 75, 12);
    const startSpeed = physics.speedKmH;
    let previous = startSpeed;
    for (let i = 0; i < Math.round(6 / SIM_DT); i++) {
      tickLane(physics, 0, 0);
      expect(physics.speedKmH).toBeLessThanOrEqual(previous + 1);
      previous = physics.speedKmH;
    }
    expect(physics.speedKmH).toBeLessThan(startSpeed - 2);
    expect(physics.speedKmH).toBeGreaterThan(20);
  });
});

describe('VehiclePhysics — steering, drift, reverse, jumps', () => {
  it('steers in the correct direction and self-centres on release', () => {
    const left = spawn(SPORTS_CAR_CONFIG);
    left.forwardSpeed = 11;
    const leftHeading = left.heading;
    for (let i = 0; i < 60; i++) {
      left.setInputs(0.35, 0, 1, false);
      stepVehicleOnTrack(track, left, SIM_DT);
    }
    expect(left.heading - leftHeading).toBeGreaterThan(0.05);

    const right = spawn(SPORTS_CAR_CONFIG);
    right.forwardSpeed = 11;
    const rightHeading = right.heading;
    for (let i = 0; i < 60; i++) {
      right.setInputs(0.35, 0, -1, false);
      stepVehicleOnTrack(track, right, SIM_DT);
    }
    expect(right.heading - rightHeading).toBeLessThan(-0.05);

    // Hands off: steering rack returns to centre
    for (let i = 0; i < 90; i++) {
      left.setInputs(0.2, 0, 0, false);
      stepVehicleOnTrack(track, left, SIM_DT);
    }
    expect(Math.abs(left.steerAngle)).toBeLessThan(0.04);
  });

  it('handbrake provokes a larger, controllable slide than a normal turn', () => {
    // Open flat asphalt (no barriers) so we isolate the tire/yaw dynamics
    const runCorner = (useHandbrake: boolean) => {
      const physics = new VehiclePhysics(SPORTS_CAR_CONFIG);
      physics.setSpawn(new THREE.Vector3(0, 0, 0), 0);
      physics.forwardSpeed = 28; // ~100 km/h
      let maxDrift = 0;
      let drifted = false;
      const steps = Math.round((useHandbrake ? 1.5 : 1.0) / SIM_DT);
      for (let i = 0; i < steps; i++) {
        physics.setGroundMetrics(0, 0, 0, SURFACE_PROPERTIES[SurfaceType.ASPHALT], false, 0);
        physics.setInputs(useHandbrake ? 0.5 : 0.8, 0, useHandbrake ? 0.7 : 0.25, useHandbrake);
        physics.step(SIM_DT);
        maxDrift = Math.max(maxDrift, physics.tireSystem.driftAngle);
        if (physics.tireSystem.isDrifting) drifted = true;
      }
      return { maxDrift, drifted, endSpeed: physics.forwardSpeed };
    };

    const gripTurn = runCorner(false);
    const handbrakeTurn = runCorner(true);
    // A grippy turn stays planted; the handbrake breaks the rear loose into a visible slide
    expect(gripTurn.maxDrift).toBeLessThan(5);
    expect(gripTurn.drifted).toBe(false);
    expect(handbrakeTurn.maxDrift).toBeGreaterThan(12);
    expect(handbrakeTurn.drifted).toBe(true);
    expect(handbrakeTurn.maxDrift).toBeGreaterThan(gripTurn.maxDrift + 8);
    // Still controllable: the car keeps rolling forward rather than spinning to a stop
    expect(handbrakeTurn.endSpeed).toBeGreaterThan(12);
  });

  it('engages reverse from standstill and drives backwards', () => {
    const physics = spawn(SPORTS_CAR_CONFIG);
    for (let i = 0; i < Math.round(2 / SIM_DT); i++) {
      physics.setInputs(0, 1, 0, false);
      stepVehicleOnTrack(track, physics, SIM_DT);
    }
    expect(physics.drivetrain.gearDisplay).toBe('R');
    expect(physics.forwardSpeed).toBeLessThan(-3);
    const reverseDistance = physics.position.distanceTo(track.startGrid.getPlayerSlot().position);
    expect(reverseDistance).toBeGreaterThan(1);

    // Throttle selects a forward gear again
    for (let i = 0; i < Math.round(1.5 / SIM_DT); i++) {
      physics.setInputs(1, 0, 0, false);
      stepVehicleOnTrack(track, physics, SIM_DT);
    }
    expect(physics.drivetrain.currentGear).toBeGreaterThanOrEqual(1);
    expect(physics.forwardSpeed).toBeGreaterThan(0);
  });

  it('launches into the air and lands under gravity without leaving the track', () => {
    const physics = spawn(SPORTS_CAR_CONFIG);
    physics.forwardSpeed = 25;
    const groundY = physics.position.y;
    physics.triggerJump(5.2);
    expect(physics.isAirborne).toBe(true);

    let maxHeight = 0;
    let airTime = 0;
    for (let i = 0; i < Math.round(3 / SIM_DT) && physics.isAirborne; i++) {
      stepVehicleOnTrack(track, physics, SIM_DT);
      if (physics.isAirborne) {
        airTime += SIM_DT;
        maxHeight = Math.max(maxHeight, physics.position.y - physics.groundElevation);
      }
    }
    expect(physics.isAirborne).toBe(false);
    expect(airTime).toBeGreaterThan(0.3);
    expect(airTime).toBeLessThan(2.5);
    expect(maxHeight).toBeGreaterThan(0.3);
    expect(maxHeight).toBeLessThan(5);
    expect(Number.isFinite(physics.position.y)).toBe(true);
    expect(Math.abs(physics.position.y - groundY)).toBeLessThan(12);
  });
});

describe('VehiclePhysics — surface effects and stability', () => {
  function stepOnSurface(physics: VehiclePhysics, surface: typeof SURFACE_PROPERTIES[SurfaceType]) {
    const ground = track.queryGroundElevation(physics.position, false, physics.closestSampleIndex);
    if (ground.closestSampleIndex !== undefined) physics.closestSampleIndex = ground.closestSampleIndex;
    physics.setGroundMetrics(ground.height, ground.bankAngle, ground.pitchAngle, surface, !ground.isRoad, ground.distance);
    physics.setTrackMetrics(ground.lateralDistance!, ground.halfRoadWidth!);
    physics.step(SIM_DT);
  }

  it('loose surfaces reduce acceleration and braking capability', () => {
    const asphalt = SURFACE_PROPERTIES[SurfaceType.ASPHALT];
    const grass = SURFACE_PROPERTIES[SurfaceType.GRASS];

    const measure = (surface: typeof asphalt) => {
      // Acceleration 0 → 60 km/h
      const accelCar = spawn(SPORTS_CAR_CONFIG);
      let accelTime = 0;
      for (let i = 0; i < Math.round(12 / SIM_DT); i++) {
        accelCar.setInputs(1, 0, centerlineSteer(track, accelCar), false);
        stepOnSurface(accelCar, surface);
        accelTime += SIM_DT;
        if (accelCar.speedKmH >= 60) break;
      }

      // Braking 60 km/h → stop
      const brakeCar = spawn(SPORTS_CAR_CONFIG);
      brakeCar.forwardSpeed = 60 / 3.6;
      const start = brakeCar.position.clone();
      let brakeDistance = 0;
      for (let i = 0; i < Math.round(10 / SIM_DT); i++) {
        brakeCar.setInputs(0, 1, centerlineSteer(track, brakeCar), false);
        stepOnSurface(brakeCar, surface);
        if (brakeCar.speedKmH < 2) {
          brakeDistance = brakeCar.position.distanceTo(start);
          break;
        }
      }
      return { accelTime, reached: accelCar.speedKmH, brakeDistance };
    };

    const onAsphalt = measure(asphalt);
    const onGrass = measure(grass);

    expect(onAsphalt.reached).toBeGreaterThanOrEqual(60);
    expect(onGrass.accelTime).toBeGreaterThan(onAsphalt.accelTime * 1.2);
    expect(onGrass.brakeDistance).toBeGreaterThan(onAsphalt.brakeDistance * 1.3);
  });

  it('stays finite and bounded under 20 seconds of erratic inputs', () => {
    const physics = spawn(SPORTS_CAR_CONFIG);
    physics.forwardSpeed = 30;
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < Math.round(20 / SIM_DT); i++) {
      if (i % 15 === 0) {
        physics.setInputs(rand(), rand() > 0.6 ? rand() : 0, rand() * 2 - 1, rand() > 0.85);
      }
      if (i === 400) physics.triggerJump(4.5);
      stepVehicleOnTrack(track, physics, SIM_DT);

      expect(Number.isFinite(physics.position.x)).toBe(true);
      expect(Number.isFinite(physics.position.y)).toBe(true);
      expect(Number.isFinite(physics.position.z)).toBe(true);
      expect(Number.isFinite(physics.heading)).toBe(true);
      expect(Number.isFinite(physics.forwardSpeed)).toBe(true);
      expect(Number.isFinite(physics.lateralSpeed)).toBe(true);
      expect(Math.abs(physics.forwardSpeed)).toBeLessThan(100);
      expect(Math.abs(physics.lateralSpeed)).toBeLessThan(60);
    }
  });
});
