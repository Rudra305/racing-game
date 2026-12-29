import { AIRacingLine } from './AIRacingLine';
import { AITargeting } from './AITargeting';
import { AISteering, AISteeringParams } from './AISteering';
import { AISpeedController } from './AISpeedController';
import { AIRecovery } from './AIRecovery';
import { AICollisionAvoidance, NearbyVehicleInfo } from './AICollisionAvoidance';
import { AIDifficultyProfile } from './AIDifficulty';
import { computeSpeedEnvelope, sampleSpeedEnvelope } from './AISpeedProfile';
import { VehiclePhysics } from '../../physics/VehiclePhysics';
import { TrackSampler } from '../../tracks/TrackSampler';
import { VehicleConfig } from '../../vehicles/VehicleConfig';

export interface AIDriverTraits {
  /** Corner-speed capability relative to the base envelope (0.90 – 1.02). */
  pace: number;
  /** Willingness to commit to passes and run side-by-side (0 – 1). */
  aggression: number;
  /** How rarely the driver makes mistakes; 1 = metronome (0 – 1). */
  consistency: number;
}

export const DEFAULT_DRIVER_TRAITS: AIDriverTraits = {
  pace: 0.98,
  aggression: 0.6,
  consistency: 0.85
};

export class AIController {
  private targeting: AITargeting = new AITargeting();
  private steering: AISteering = new AISteering();
  private speedController: AISpeedController = new AISpeedController();
  private recovery: AIRecovery = new AIRecovery();
  private avoidance: AICollisionAvoidance = new AICollisionAvoidance();

  // Driver personalized line preference
  public driverLineOffset: number = 0;
  public traits: AIDriverTraits;

  // Cached vehicle-specific cornering envelope for the active racing line
  private speedEnvelope: Float32Array | null = null;
  private envelopeLine: AIRacingLine | null = null;
  private envelopeConfig: VehicleConfig | null = null;

  private isEnabled: boolean = false;
  private errorTimer: number = 0;
  private currentError: number = 0;

  constructor(lineOffset: number = 0, traits: Partial<AIDriverTraits> = {}) {
    this.driverLineOffset = lineOffset;
    this.traits = { ...DEFAULT_DRIVER_TRAITS, ...traits };
  }

  public setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
  }

  public reset(): void {
    this.steering.reset();
    this.speedController.reset();
    this.recovery.reset();
    this.avoidance.reset();
    this.errorTimer = 0;
    this.currentError = 0;
  }

  private ensureSpeedEnvelope(racingLine: AIRacingLine, config: VehicleConfig): Float32Array {
    if (!this.speedEnvelope || this.envelopeLine !== racingLine || this.envelopeConfig !== config) {
      const curvatures = new Float64Array(racingLine.points.length);
      for (let i = 0; i < racingLine.points.length; i++) {
        curvatures[i] = racingLine.points[i].curvature;
      }
      this.speedEnvelope = computeSpeedEnvelope(curvatures, config, racingLine.totalLength);
      this.envelopeLine = racingLine;
      this.envelopeConfig = config;
    }
    return this.speedEnvelope;
  }

  /**
   * Commands a normalized steering value through the direct rack-angle path so the
   * AI is not reshaped by the human input deadzone / cubic curve / rack smoothing.
   * The speed taper mirrors SteeringSystem so high-speed authority stays progressive.
   */
  private applySteering(physics: VehiclePhysics, steerCommand: number): void {
    const speedKmH = Math.abs(physics.forwardSpeed) * 3.6;
    const speedAboveBase = Math.max(0, (speedKmH - 30.0) / 120.0);
    const speedTaper = Math.max(0.28, 1.0 / (1.0 + speedAboveBase * 1.35));
    const maxAngle = physics.config.handling.maxSteerAngle;
    physics.setDirectSteerAngle(steerCommand * speedTaper * maxAngle);
  }

  /**
   * Evaluates AI decisions and sets throttle, brake, steer inputs on the vehicle physics.
   */
  public updateDecision(
    physics: VehiclePhysics,
    racingLine: AIRacingLine,
    sampler: TrackSampler,
    profile: AIDifficultyProfile,
    nearbyVehicles: NearbyVehicleInfo[],
    dt: number,
    selfVehicleIndex?: number
  ): void {
    if (!this.isEnabled) {
      physics.setDirectSteerAngle(null);
      physics.setInputs(0, 0, 0, false);
      return;
    }

    // 1. Check recovery state (driver reaction speed scales how quickly recovery resolves)
    const recoveryResult = this.recovery.update(physics, sampler, profile.recoverySpeed, dt);
    if (recoveryResult.isRecovering) {
      this.applySteering(physics, recoveryResult.steer);
      physics.setInputs(
        recoveryResult.throttle,
        recoveryResult.brake,
        0,
        false
      );
      return;
    }

    // 2. Collision avoidance with road boundary protection
    const overtakeAggression = Math.min(1.0, profile.overtakeAggression * (0.65 + 0.7 * this.traits.aggression));
    const avoidanceOut = this.avoidance.computeAvoidance(
      physics.position,
      physics.trackDistance,
      physics.trackLateralDist,
      physics.trackHalfWidth,
      sampler.totalLength,
      nearbyVehicles,
      overtakeAggression,
      dt,
      selfVehicleIndex
    );

    // 3. Subtle human variance error model (more consistent drivers make fewer mistakes)
    const errorProbability = profile.errorProbability * (1.6 - this.traits.consistency);
    const errorIntensity = profile.errorIntensity * (1.6 - this.traits.consistency);
    this.errorTimer += dt;
    if (this.errorTimer > 1.2) {
      this.errorTimer = 0;
      if (errorProbability > 0 && Math.random() < errorProbability) {
        this.currentError = (Math.random() * 2.0 - 1.0) * errorIntensity;
      } else {
        this.currentError *= 0.5;
      }
    }

    // 4. Look-ahead targeting along optimized racing line
    const driverOffset = (this.driverLineOffset * profile.lineOffsetMax * (1.0 - profile.apexStrictness * 0.5));
    const totalLateralOffset = driverOffset + avoidanceOut.lateralOffset + this.currentError;

    const target = this.targeting.getTarget(
      racingLine,
      physics.trackDistance,
      physics.forwardSpeed,
      totalLateralOffset,
      profile.lookAheadFactor
    );

    // 5. Stanley path tracking steering with yaw damping
    const steerParams: AISteeringParams = {
      pGain: profile.steeringP,
      dGain: profile.steeringD,
      crossTrackGain: profile.crossTrackK,
      smoothingRate: profile.steeringSmoothing
    };

    const steer = this.steering.computeSteering(
      physics.position,
      physics.heading,
      physics.forwardSpeed,
      physics.yawRate,
      target.position,
      target.tangent,
      target.normal,
      steerParams,
      dt
    );

    // 6. Dynamic speed control from this car's own physics-based cornering envelope
    const envelope = this.ensureSpeedEnvelope(racingLine, physics.config);
    let envelopeSpeed = sampleSpeedEnvelope(envelope, physics.trackDistance, racingLine.totalLength);

    // Driver skill braking anticipation:
    // Earlier braking anticipation on easier difficulties; threshold braking on Hard/Expert
    if (profile.brakingDistanceMultiplier > 1.0) {
      const marginDist = Math.min(48.0, Math.abs(physics.forwardSpeed) * 0.9 * (profile.brakingDistanceMultiplier - 1.0) + 4.0);
      const lookaheadSpeed = sampleSpeedEnvelope(envelope, physics.trackDistance + marginDist, racingLine.totalLength);
      envelopeSpeed = Math.min(envelopeSpeed, lookaheadSpeed);
    }

    const targetSpeed =
      envelopeSpeed * profile.targetSpeedFactor * this.traits.pace * avoidanceOut.speedMultiplier;

    const speedControls = this.speedController.computeControls(
      physics.forwardSpeed,
      targetSpeed,
      profile.brakingAggression,
      physics.isOffRoad,
      dt
    );

    // 7. Modulate corner exit throttle: full commitment on exit
    let finalThrottle = speedControls.throttle;
    const isExtremeSlide = Math.abs(physics.lateralG) > 1.6 && Math.abs(steer) > 0.55;
    if (isExtremeSlide && physics.forwardSpeed > 20.0) {
      finalThrottle *= 0.85; // Modulate only during excessive lateral slip to avoid spinout
    } else if (Math.abs(steer) < 0.35 && speedControls.throttle > 0.10) {
      finalThrottle = Math.min(1.0, finalThrottle * profile.cornerExitAggression * 1.15);
    }

    // 8. Set inputs directly on existing VehiclePhysics
    this.applySteering(physics, steer);
    physics.setInputs(
      finalThrottle,
      speedControls.brake,
      0,
      false
    );
  }
}
