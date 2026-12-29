import { describe, expect, it } from 'vitest';
import { SteeringSystem, DEFAULT_STEERING_SETTINGS } from '../src/vehicles/SteeringSystem';

const dt = 1 / 60;

function holdInput(system: SteeringSystem, input: number, speedKmH: number, seconds: number): number {
  let angle = system.currentSteerAngle;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    angle = system.update(dt, input, speedKmH, 0);
  }
  return angle;
}

describe('SteeringSystem', () => {
  it('stays centred with no input', () => {
    const steering = new SteeringSystem();
    expect(steering.currentSteerAngle).toBe(0);
    expect(steering.update(dt, 0, 120, 0)).toBe(0);
  });

  it('ignores inputs inside the deadzone', () => {
    const steering = new SteeringSystem();
    steering.settings = { ...DEFAULT_STEERING_SETTINGS, deadzone: 0.1 };
    const angle = holdInput(steering, 0.05, 50, 0.5);
    expect(angle).toBe(0);
  });

  it('steers toward positive angle for positive input and clamps to max angle', () => {
    const steering = new SteeringSystem(0.52);
    const angle = holdInput(steering, 1, 20, 2);
    expect(angle).toBeGreaterThan(0);
    expect(angle).toBeLessThanOrEqual(steering.maxSteeringAngle);
    expect(steering.telemetry.finalSteeringAngle).toBe(angle);
  });

  it('reduces steering authority at high speed', () => {
    const lowSpeed = new SteeringSystem();
    const highSpeed = new SteeringSystem();
    const lowAngle = holdInput(lowSpeed, 1, 20, 1);
    const highAngle = holdInput(highSpeed, 1, 200, 1);
    expect(Math.abs(highAngle)).toBeLessThan(Math.abs(lowAngle));
    expect(highSpeed.telemetry.speedMultiplier).toBeLessThan(1);
  });

  it('reaches meaningful lock quickly (responsive keyboard turn-in)', () => {
    const steering = new SteeringSystem(0.52);
    const at100 = holdInput(steering, 1, 100, 0.1);
    // Within 100 ms the rack should already be moving strongly toward the target
    expect(Math.abs(at100)).toBeGreaterThan(0.12);
    const at250 = holdInput(steering, 1, 100, 0.15);
    expect(Math.abs(at250)).toBeGreaterThan(0.2);
    // Still progressive: full input does not reach the mechanical lock at speed
    expect(Math.abs(at250)).toBeLessThan(steering.maxSteeringAngle);
  });

  it('centres itself after the input is released', () => {
    const steering = new SteeringSystem();
    holdInput(steering, 1, 40, 0.6);
    expect(Math.abs(steering.currentSteerAngle)).toBeGreaterThan(0.01);

    holdInput(steering, 0, 40, 1.5);
    expect(Math.abs(steering.currentSteerAngle)).toBeLessThan(0.01);
  });

  it('applies handling presets', () => {
    const steering = new SteeringSystem();
    steering.applyPreset('Arcade');
    expect(steering.settings.preset).toBe('Arcade');
    expect(steering.settings.sensitivity).toBe(1.25);
    expect(steering.settings.steeringAssist).toBe('MEDIUM');

    steering.applyPreset('Simulation');
    expect(steering.settings.steeringAssist).toBe('OFF');
    expect(steering.settings.sensitivity).toBe(0.85);
  });
});
