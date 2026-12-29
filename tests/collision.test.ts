import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { resolveVehiclePair } from '../src/physics/CollisionResolver';
import { VehiclePhysics } from '../src/physics/VehiclePhysics';
import { SPORTS_CAR_CONFIG, SUPERCAR_CONFIG } from '../src/vehicles/VehicleConfig';

function makeCar(x: number, z: number, heading: number, forwardSpeed: number, lateralSpeed = 0, config = SPORTS_CAR_CONFIG) {
  const car = new VehiclePhysics(config);
  car.setSpawn(new THREE.Vector3(x, 0, z), heading);
  car.forwardSpeed = forwardSpeed;
  car.lateralSpeed = lateralSpeed;
  return car;
}

function worldVelocity(car: VehiclePhysics): { x: number; z: number } {
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  return {
    x: car.forwardSpeed * sin + car.lateralSpeed * cos,
    z: car.forwardSpeed * cos - car.lateralSpeed * sin
  };
}

describe('CollisionResolver — vehicle to vehicle', () => {
  it('returns zero for cars that are far apart', () => {
    const a = makeCar(0, 0, 0, 30);
    const b = makeCar(0, 50, 0, 30);
    const severity = resolveVehiclePair(a, b);
    expect(severity).toBe(0);
    expect(a.forwardSpeed).toBe(30);
    expect(b.forwardSpeed).toBe(30);
  });

  it('rear-end impact slows the hitter, speeds up the leader, and conserves momentum', () => {
    const a = makeCar(0, 0, 0, 22);      // hitting car, +Z heading
    const b = makeCar(0, 4.0, 0, 10);    // leader, slightly overlapping bumper-to-bumper
    const massA = a.config.mass;
    const massB = b.config.mass;
    const momentumBefore = massA * 22 + massB * 10;

    const severity = resolveVehiclePair(a, b);

    expect(severity).toBeGreaterThan(5);
    expect(a.forwardSpeed).toBeLessThan(22);
    expect(b.forwardSpeed).toBeGreaterThan(10);
    expect(a.forwardSpeed).toBeLessThan(b.forwardSpeed);
    expect(b.forwardSpeed - a.forwardSpeed).toBeLessThan(4); // closing speed nearly eliminated

    const momentumAfter = massA * a.forwardSpeed + massB * b.forwardSpeed;
    expect(Math.abs(momentumAfter - momentumBefore) / momentumBefore).toBeLessThan(0.05);

    // Should remain essentially straight (centre hit): no big spin
    expect(Math.abs(a.yawRate)).toBeLessThan(0.6);
    expect(Math.abs(b.yawRate)).toBeLessThan(0.6);
  });

  it('transfers more speed to a lighter car and less to a heavier one', () => {
    // SUPERCAR (1280 kg) rear-ends the heavier SPORTS car (1420 kg)
    const light = makeCar(0, 0, 0, 22, 0, SUPERCAR_CONFIG);
    const heavy = makeCar(0, 4.0, 0, 10, 0, SPORTS_CAR_CONFIG);
    const lightMass = light.config.mass;
    const heavyMass = heavy.config.mass;
    const momentumBefore = lightMass * 22 + heavyMass * 10;
    resolveVehiclePair(light, heavy);
    const momentumAfter = lightMass * light.forwardSpeed + heavyMass * heavy.forwardSpeed;
    expect(Math.abs(momentumAfter - momentumBefore) / momentumBefore).toBeLessThan(0.05);
    // The lighter car loses more speed than the heavier car gains
    expect(22 - light.forwardSpeed).toBeGreaterThan(heavy.forwardSpeed - 10);
  });

  it('side-by-side contact pushes cars apart without destroying their forward speed', () => {
    // A is stationary in lane; B closes laterally from the right (+X) at 2 m/s while both roll at 30 m/s
    const a = makeCar(0, 0, 0, 30, 0);
    const b = makeCar(1.6, 0, 0, 30, -2);
    const severity = resolveVehiclePair(a, b);

    expect(severity).toBeGreaterThan(1);
    // Pushed apart laterally: A toward -X, B toward +X (X is "right" for heading 0)
    expect(a.lateralSpeed).toBeLessThan(-0.1);
    expect(b.lateralSpeed).toBeGreaterThan(-2); // its inward slide is arrested / reversed
    expect(a.position.x).toBeLessThan(0);
    expect(b.position.x).toBeGreaterThan(1.6);
    // Forward speed largely retained in a flat side swipe
    expect(a.forwardSpeed).toBeGreaterThan(28);
    expect(b.forwardSpeed).toBeGreaterThan(28);
    // Symmetric contact should barely rotate either car
    expect(Math.abs(a.yawRate)).toBeLessThan(0.5);
    expect(Math.abs(b.yawRate)).toBeLessThan(0.5);
  });

  it('off-centre T-bone imparts yaw to the struck car', () => {
    // A drives along +X into the rear corner of B (which faces +Z)
    const a = makeCar(0, 0, Math.PI / 2, 16);
    const b = makeCar(3.0, 1.2, 0, 0);
    const severity = resolveVehiclePair(a, b);

    expect(severity).toBeGreaterThan(3);
    // B is knocked sideways (+X) and spun counter-/clockwise from the offset hit
    const velB = worldVelocity(b);
    expect(velB.x).toBeGreaterThan(1);
    expect(Math.abs(b.yawRate)).toBeGreaterThan(0.05);
    // A loses forward speed in the crash
    expect(a.forwardSpeed).toBeLessThan(16);
  });

  it('separates overlapping cars so a second resolve finds little or no penetration', () => {
    const a = makeCar(0, 0, 0, 22);
    const b = makeCar(0, 4.0, 0, 10);
    resolveVehiclePair(a, b);
    const second = resolveVehiclePair(a, b);
    expect(second).toBeLessThan(1);
  });
});

describe('VehiclePhysics — barrier collision response', () => {
  it('head-on barrier hit bounces slightly, kills speed, and ejects the car', () => {
    const car = makeCar(0, 0, 0, 30); // heading +Z
    const normal = new THREE.Vector3(0, 0, -1); // wall ahead of the car
    const severity = car.applyCollisionImpulse(normal, 0.2);

    expect(severity).toBeCloseTo(30, 1);
    expect(car.position.z).toBeLessThanOrEqual(-0.2 - 0.01);
    expect(car.forwardSpeed).toBeLessThan(0);
    expect(car.forwardSpeed).toBeGreaterThan(-12);
    expect(Math.abs(car.lateralSpeed)).toBeLessThan(0.5);
  });

  it('shallow scrape preserves most speed, pushes the car off the wall, and aligns the nose', () => {
    // Moving mostly +Z with a slight angle toward the right-hand wall (normal points -X back to track)
    const car = makeCar(0, 0, 0.12, 30);
    const normal = new THREE.Vector3(-1, 0, 0);
    const beforeHeading = car.heading;
    const severity = car.applyCollisionImpulse(normal, 0.05);

    expect(severity).toBeGreaterThan(2);
    expect(severity).toBeLessThan(5);
    expect(car.forwardSpeed).toBeGreaterThan(30 * 0.82); // keeps most of its momentum
    expect(car.position.x).toBeLessThan(0); // ejected away from the wall
    // Car is nudged parallel to the barrier (heading error shrinks)
    expect(Math.abs(car.heading)).toBeLessThan(Math.abs(beforeHeading));
    // Velocity now points away from the wall
    const vel = worldVelocity(car);
    expect(vel.x).toBeLessThanOrEqual(0.01);
  });

  it('low-speed contact does not reverse or launch the car', () => {
    const car = makeCar(0, 0, 0, 2.5);
    const severity = car.applyCollisionImpulse(new THREE.Vector3(0, 0, -1), 0.05);
    expect(severity).toBeGreaterThan(0.5);
    expect(car.forwardSpeed).toBeGreaterThan(-1);
    expect(car.forwardSpeed).toBeLessThanOrEqual(0.5);
  });

  it('never increases total kinetic energy in a barrier or car-car hit', () => {
    const a = makeCar(0, 0, 0, 25);
    const b = makeCar(0, 4.0, 0, 8);
    const keBefore = 0.5 * a.config.mass * 25 * 25 + 0.5 * b.config.mass * 8 * 8;
    resolveVehiclePair(a, b);
    const keAfter = 0.5 * a.config.mass * a.forwardSpeed ** 2 + 0.5 * b.config.mass * b.forwardSpeed ** 2;
    expect(keAfter).toBeLessThanOrEqual(keBefore + 1e-6);

    const wall = makeCar(0, 0, 0, 25);
    const keWallBefore = 0.5 * wall.config.mass * 25 * 25;
    wall.applyCollisionImpulse(new THREE.Vector3(0, 0, -1), 0.1);
    const keWallAfter = 0.5 * wall.config.mass * wall.forwardSpeed ** 2;
    expect(keWallAfter).toBeLessThanOrEqual(keWallBefore);
  });
});
