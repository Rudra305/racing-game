import { VehicleConfig } from './VehicleConfig';
import { WheelSuspensionState } from './SuspensionSystem';

export interface TireForces {
  /** Forward drive force delivered to the ground (N, >= 0). */
  totalDriveForce: number;
  /** Brake force magnitude opposing forward travel (N, >= 0). */
  totalBrakeForce: number;
  /** Body-frame lateral force at the centre of gravity (+right, N). */
  lateralForce: number;
  /** Body-frame yaw moment about the vertical axis (+ increases yawRate, N·m). */
  yawMoment: number;
  aligningTorque: number;
  /** Body slip angle at the centre of gravity (radians). */
  slipAngle: number;
  /** Front / rear axle slip angles (radians). */
  frontSlipAngle: number;
  rearSlipAngle: number;
  isDrifting: boolean;
}

/**
 * Peak lateral friction coefficient a tire can produce. The AI speed envelope plans corners
 * at a lower 1.18 g ceiling, leaving headroom to hold a line at the limit without sliding.
 */
export const PEAK_LATERAL_MU = 1.4;

// Pacejka "magic formula" with E = 0: Fy / FyMax = sin(C · atan(B · α)).
// B = 14 puts peak lateral grip at ~9.5° of slip; C = 1.35 gives a gentle falloff past
// the peak so an overdriven tire loses grip progressively instead of snapping away.
export const PACEJKA_B = 14.0;
export const PACEJKA_C = 1.35;

/** How far the lateral force has built up at a given slip angle (radians), signed −1..1. */
export function pacejkaLateralFraction(slipAngle: number): number {
  return -Math.sin(PACEJKA_C * Math.atan(PACEJKA_B * slipAngle));
}

/**
 * Lateral grip remaining once an axle spends part of its friction circle on longitudinal
 * force (drive or brake). `utilization` is |Fx| / FxMax (0 = pure cornering, 1 = at the
 * traction limit). Softer than a pure friction ellipse — like ABS/ESC-equipped tires — so
 * threshold braking still leaves half the grip for steering instead of washing out.
 */
export function combinedSlipScale(utilization: number): number {
  const used = Math.min(1, Math.abs(utilization));
  return Math.sqrt(Math.max(0.25, 1 - 0.75 * used * used));
}

/** Grip falls slightly as an axle is pressed into the road by weight transfer or downforce. */
export function loadSensitivity(axleLoad: number, staticAxleLoad: number): number {
  if (staticAxleLoad <= 0) return 1;
  return Math.max(0.85, Math.min(1.08, 1 - 0.06 * (axleLoad / staticAxleLoad - 1)));
}

export class TireSystem {
  private config: VehicleConfig;

  // Drift State
  public isDrifting: boolean = false;
  public driftAngle: number = 0; // degrees
  public driftTime: number = 0;
  /** Forces produced by the most recent calculation (for telemetry and tests). */
  public lastForces: TireForces | null = null;

  constructor(config: VehicleConfig) {
    this.config = config;
  }

  public setConfig(config: VehicleConfig): void {
    this.config = config;
    this.reset();
  }

  public reset(): void {
    this.isDrifting = false;
    this.driftAngle = 0;
    this.driftTime = 0;
    this.lastForces = null;
  }

  /**
   * Computes per-axle tire forces from real slip angles: a Pacejka lateral curve with load
   * sensitivity, a combined-slip friction circle against drive/brake demand, and the
   * resulting yaw moment from the front/rear force split.
   */
  public calculateTireForces(
    dt: number,
    forwardSpeed: number,
    lateralSpeed: number,
    yawRate: number,
    steerAngle: number,
    requestedDriveForce: number,
    brakeInput: number,
    handbrake: boolean,
    surfaceGrip: number,
    suspensionWheels: WheelSuspensionState[]
  ): TireForces {
    const cfg = this.config;
    const absSpeed = Math.abs(forwardSpeed);
    const travelDir = forwardSpeed < 0 ? -1 : 1;

    const Lf = cfg.dimensions.wheelBase * 0.5;
    const Lr = cfg.dimensions.wheelBase * 0.5;

    // 1. Dynamic axle loads from the suspension (static weight + transfer + downforce)
    const fzFront = suspensionWheels[0].normalForce + suspensionWheels[1].normalForce;
    const fzRear = suspensionWheels[2].normalForce + suspensionWheels[3].normalForce;
    const fzTotal = fzFront + fzRear;

    // 2. Slip Angles (Front & Rear)
    // The floor on longitudinal speed keeps the angle finite near standstill; reversing
    // flips the steering contribution because the rolling direction is reversed.
    const safeLongSpeed = Math.max(1.0, absSpeed);
    const alphaFront = Math.atan2(lateralSpeed + yawRate * Lf, safeLongSpeed) - steerAngle * travelDir;
    const alphaRear = Math.atan2(lateralSpeed - yawRate * Lr, safeLongSpeed);

    const overallSlipAngle = Math.atan2(lateralSpeed, safeLongSpeed);
    this.driftAngle = Math.abs(overallSlipAngle * (180 / Math.PI));

    // 3. Longitudinal Drive & Brake Distribution
    const baseWeight = cfg.mass * 9.81;
    const effectiveNormalLoad = Math.max(fzTotal, baseWeight);

    // Surface-limited drive traction (uses dynamic load: downforce + weight transfer + surface grip)
    const muTraction = (cfg.handling.baseGrip / 26.0) * 1.18;
    const drivenRatio =
      cfg.transmission.driveType === 'RWD' ? 0.65 : cfg.transmission.driveType === 'FWD' ? 0.45 : 1.0;
    const maxDriveTraction = effectiveNormalLoad * muTraction * drivenRatio * surfaceGrip;
    let driveForce = Math.min(Math.max(0, requestedDriveForce), maxDriveTraction);

    // Friction coefficient scaled with vehicle handling grip tier
    const muBraking = (cfg.handling.baseGrip / 26.0) * 1.15;
    const maxBrakingTraction = effectiveNormalLoad * muBraking * surfaceGrip;

    let serviceBrakeForce = 0;
    if (brakeInput > 0) {
      const demandedBrake = brakeInput * cfg.braking.brakePower * 220.0;
      serviceBrakeForce = Math.min(maxBrakingTraction, demandedBrake);
    }
    let handbrakeForce = 0;
    if (handbrake) {
      const handbrakeLimit = effectiveNormalLoad * 0.55 * muBraking * surfaceGrip;
      handbrakeForce = Math.min(handbrakeLimit, cfg.braking.handbrakePower * 180.0);
    }
    let brakeForce = serviceBrakeForce + handbrakeForce;

    // If airborne or completely unweighted, zero out drive and brake forces applied to ground
    if (fzTotal <= 1.0) {
      driveForce = 0;
      brakeForce = 0;
      serviceBrakeForce = 0;
      handbrakeForce = 0;
    }

    // 4. Drift State
    if (this.driftAngle > 12.0 && absSpeed > 10.0 && fzTotal > 1.0) {
      this.isDrifting = true;
      this.driftTime += dt;
    } else {
      this.isDrifting = false;
      this.driftTime = 0;
    }

    // 5. Combined Slip: how much of each axle's friction circle the pedals are using.
    // Brakes can consume nearly the whole circle (locked wheels wash out to understeer), while
    // drive force costs at most half of it: the traction clamp already accounts for wheelspin
    // losses, so flooring the throttle should loosen the rear, not erase its grip.
    const DRIVE_COMBINED_COST = 0.5;
    const driveType = cfg.transmission.driveType;
    const frontDriveShare =
      driveType === 'FWD' ? 1.0 : driveType === 'AWD' ? Math.max(0, Math.min(1, 1 - cfg.transmission.torqueBias)) : 0;
    const rearDriveShare = 1 - frontDriveShare;
    const frontBias = Math.max(0, Math.min(1, cfg.braking.frontBias));

    const muLong = (cfg.handling.baseGrip / 26.0) * 1.18 * surfaceGrip;
    const capFront = fzFront * muLong;
    const capRear = fzRear * muLong;
    const brakeUtilFront = capFront > 1 ? serviceBrakeForce * frontBias / capFront : 0;
    const brakeUtilRear = capRear > 1 ? (serviceBrakeForce * (1 - frontBias) + handbrakeForce) / capRear : 0;
    const driveFraction = maxDriveTraction > 1 ? Math.min(1, driveForce / maxDriveTraction) : 0;
    const driveUtil = driveFraction * DRIVE_COMBINED_COST;
    const utilizationFront = Math.hypot(brakeUtilFront, driveUtil * frontDriveShare);
    const utilizationRear = Math.hypot(brakeUtilRear, driveUtil * rearDriveShare);

    // 6. Lateral Capacity per Axle
    const staticAxleLoad = baseWeight * 0.5;
    const muLatFront = PEAK_LATERAL_MU * surfaceGrip * loadSensitivity(fzFront, staticAxleLoad);
    let muLatRear = PEAK_LATERAL_MU * surfaceGrip * loadSensitivity(fzRear, staticAxleLoad);

    // Handbrake: dramatically reduces rear lateral grip to provoke controlled oversteer
    const driftGripRatio = Math.min(1, cfg.handling.driftGrip / cfg.handling.baseGrip);
    if (handbrake) {
      muLatRear = Math.min(muLatRear, PEAK_LATERAL_MU * surfaceGrip * driftGripRatio * 0.85);
    }
    // In a sustained drift the rear stays partially loose so the slide carries smoothly
    if (this.isDrifting) {
      muLatRear = Math.min(muLatRear, PEAK_LATERAL_MU * surfaceGrip * driftGripRatio * 1.1);
    }

    // Tire forces must vanish as the car stops, otherwise a stationary car could rotate on
    // its own tires just by turning the wheel.
    const speedFade = Math.min(1, absSpeed / 1.2);

    const latCapacityFront = fzFront * muLatFront * combinedSlipScale(utilizationFront) * speedFade;
    const latCapacityRear = fzRear * muLatRear * combinedSlipScale(utilizationRear) * speedFade;

    // 7. Lateral Forces & Yaw Moment
    const latForceFront = latCapacityFront * pacejkaLateralFraction(alphaFront);
    const latForceRear = latCapacityRear * pacejkaLateralFraction(alphaRear);
    const cosSteer = Math.cos(steerAngle);

    const lateralForce = latForceFront * cosSteer + latForceRear;
    const yawMoment = Lf * latForceFront * cosSteer - Lr * latForceRear;

    // Self-aligning torque on front axle (gives realistic steering wheel centering)
    const aligningTorque = -latForceFront * 0.35;

    const forces: TireForces = {
      totalDriveForce: driveForce,
      totalBrakeForce: brakeForce,
      lateralForce,
      yawMoment,
      aligningTorque,
      slipAngle: overallSlipAngle,
      frontSlipAngle: alphaFront,
      rearSlipAngle: alphaRear,
      isDrifting: this.isDrifting
    };
    this.lastForces = forces;
    return forces;
  }
}
