import { VehicleConfig } from './VehicleConfig';

export interface WheelSuspensionState {
  displacement: number; // in meters (from rest height)
  compression: number;  // 0.0 to 1.0
  normalForce: number;  // Normal vertical load in Newtons
  velocity: number;     // Vertical travel velocity
}

export class SuspensionSystem {
  private config: VehicleConfig;

  // 4 Wheels: 0=FL, 1=FR, 2=RL, 3=RR
  public wheels: WheelSuspensionState[] = [];

  // Body visual dynamic angles
  public bodyPitch: number = 0; // Dive/Squat (radians)
  public bodyRoll: number = 0;  // Cornering lean (radians)
  public curbVibration: number = 0;

  private curbVibePhase: number = 0;

  constructor(config: VehicleConfig) {
    this.config = config;
    for (let i = 0; i < 4; i++) {
      this.wheels.push({
        displacement: 0,
        compression: 0.5,
        normalForce: (config.mass * 9.81) / 4,
        velocity: 0
      });
    }
  }

  public setConfig(config: VehicleConfig): void {
    this.config = config;
    this.reset();
  }

  public reset(): void {
    const baseLoad = (this.config.mass * 9.81) / 4;
    for (let i = 0; i < 4; i++) {
      this.wheels[i].displacement = 0;
      this.wheels[i].compression = 0.5;
      this.wheels[i].normalForce = baseLoad;
      this.wheels[i].velocity = 0;
    }
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.curbVibration = 0;
  }

  /**
   * Updates spring-damper dynamics, longitudinal/lateral weight transfer, and curb rumble.
   */
  public update(
    dt: number,
    acceleration: number,
    lateralG: number,
    speedKmH: number,
    onCurb: boolean,
    isAirborne: boolean
  ): void {
    const cfg = this.config;
    const susp = cfg.suspension;
    const totalMass = cfg.mass;
    const g = 9.81;

    // Aerodynamic Downforce: F_df = 0.5 * rho * C_df * A_frontal * v^2
    const speedMs = speedKmH / 3.6;
    const airDensity = 1.225;
    const downforceCoeff = cfg.aerodynamics?.downforceCoefficient ?? 0.4;
    const frontalArea = cfg.aerodynamics?.frontalArea ?? 2.0;
    const totalDownforce = 0.5 * airDensity * downforceCoeff * frontalArea * (speedMs * speedMs);
    const downforcePerWheel = totalDownforce / 4;

    const baseWheelLoad = (totalMass * g) / 4 + downforcePerWheel;

    if (isAirborne) {
      // Vehicle in air: suspension extends toward rest limits, load goes to zero
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        w.displacement += (-susp.maxTravel - w.displacement) * 8.0 * dt;
        w.compression = 0;
        w.normalForce = 0;
      }
      this.bodyPitch *= Math.exp(-2.0 * dt);
      this.bodyRoll *= Math.exp(-2.0 * dt);
      return;
    }

    // 1. Weight Transfer Calculations
    const cogHeight = cfg.dimensions.height * 0.42;
    const wheelBase = cfg.dimensions.wheelBase;
    const trackWidth = cfg.dimensions.trackWidth;

    // Longitudinal transfer: Acceleration unloads front, loads rear; braking does opposite
    // deltaF_long = (m * a * h_cog) / (2 * wheelbase)
    const deltaF_long = (totalMass * acceleration * cogHeight) / (2 * wheelBase);

    // Lateral transfer: Centripetal force unloads inside wheels, loads outside wheels
    // deltaF_lat = (m * lateralG * g * h_cog) / (2 * trackWidth)
    const deltaF_lat = (totalMass * (lateralG * g) * cogHeight) / (2 * trackWidth);

    // Dynamic wheel loads, conserving total vertical load:
    // longitudinal transfer shifts load between axles, lateral transfer shifts load
    // left/right within each axle, and a wheel cannot carry negative load (inside lift).
    const totalLoad = baseWheelLoad * 4;
    const frontTotal = Math.max(0, Math.min(totalLoad, baseWheelLoad * 2 - deltaF_long));
    const rearTotal = totalLoad - frontTotal;
    const latFront = Math.max(-frontTotal * 0.5, Math.min(frontTotal * 0.5, deltaF_lat));
    const latRear = Math.max(-rearTotal * 0.5, Math.min(rearTotal * 0.5, deltaF_lat));
    const loads = [
      Math.max(50, frontTotal * 0.5 - latFront), // FL
      Math.max(50, frontTotal * 0.5 + latFront), // FR
      Math.max(50, rearTotal * 0.5 - latRear),   // RL
      Math.max(50, rearTotal * 0.5 + latRear)    // RR
    ];

    // 2. Curb Vibration Rumble (Subtle, realistic road feedback)
    let curbOffset = 0;
    if (onCurb && speedKmH > 10) {
      this.curbVibePhase += dt * Math.min(45.0, speedKmH * 0.4);
      curbOffset = Math.sin(this.curbVibePhase) * 0.004;
      this.curbVibration = Math.abs(curbOffset);
    } else {
      this.curbVibration *= Math.exp(-18.0 * dt);
    }

    // 3. Critically Damped Spring-Damper Simulation per Wheel
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.normalForce = loads[i];

      // Target displacement based on load vs spring stiffness:
      // Higher load = compression (wheel moves UP relative to chassis, targetDisp > 0)
      // Lower load = extension/droop (wheel moves DOWN relative to chassis, targetDisp < 0)
      const targetDisp = ((loads[i] - baseWheelLoad) / (susp.stiffness * 800)) + (i % 2 === 0 ? curbOffset : -curbOffset);
      const clampedTarget = Math.max(-susp.maxTravel, Math.min(susp.maxTravel, targetDisp));

      // Critically damped harmonic tracking (zeta >= 1.0) to eliminate resonant vibration
      const k = susp.stiffness * 1.5;
      const criticalDamping = 2.0 * Math.sqrt(k);
      const effectiveDamping = Math.max(susp.damping * 1.8, criticalDamping * 1.05);

      const springForce = (clampedTarget - w.displacement) * k;
      const dampingForce = -w.velocity * effectiveDamping;
      const vertAcc = springForce + dampingForce;

      w.velocity += vertAcc * dt;
      w.displacement += w.velocity * dt;
      w.displacement = Math.max(-susp.maxTravel, Math.min(susp.maxTravel, w.displacement));

      w.compression = (w.displacement + susp.maxTravel) / (2 * susp.maxTravel);
    }

    // 4. Visual Body Pitch and Roll Angles (radians)
    // Anti-dive / anti-squat suspension linkage geometry limits pitch angle
    const frontDisp = (this.wheels[0].displacement + this.wheels[1].displacement) * 0.5;
    const rearDisp = (this.wheels[2].displacement + this.wheels[3].displacement) * 0.5;
    const pitchFactor = 0.20; // Limits nosedive/squat for tight sports car dynamics
    const maxPitch = 0.018;   // Clamped to ~1.03 degrees max pitch
    const rawTargetPitch = ((frontDisp - rearDisp) / wheelBase) * pitchFactor;
    const targetPitch = Math.max(-maxPitch, Math.min(maxPitch, rawTargetPitch));

    // Roll: left vs right average displacement
    // Anti-roll bar (ARB) sway bar stiffness limits lateral body lean
    const leftDisp = (this.wheels[0].displacement + this.wheels[2].displacement) * 0.5;
    const rightDisp = (this.wheels[1].displacement + this.wheels[3].displacement) * 0.5;
    const rollFactor = 0.20; // Limits body roll for planted GT cornering
    const maxRoll = 0.022;   // Clamped to ~1.26 degrees max roll
    const rawTargetRoll = ((leftDisp - rightDisp) / trackWidth) * rollFactor;
    const targetRoll = Math.max(-maxRoll, Math.min(maxRoll, rawTargetRoll));

    // Smooth body motion to avoid high-frequency jitter
    const bodyDamp = 14.0;
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1.0, bodyDamp * dt);
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1.0, bodyDamp * dt);
  }
}
