import * as THREE from 'three';
import { Track } from '../../src/tracks/Track';
import { TrackDefinition } from '../../src/tracks/TrackTypes';
import {
  ALPINE_CIRCUIT_CONFIG,
  CANYON_DIABLO_CONFIG,
  COASTAL_SPEEDWAY_CONFIG,
  GP_TECHNICAL_CONFIG
} from '../../src/tracks/TrackManager';
import { AIRacingLine } from '../../src/game/ai/AIRacingLine';
import { AIController } from '../../src/game/ai/AIController';
import { AIDifficultyProfile } from '../../src/game/ai/AIDifficulty';
import { NearbyVehicleInfo } from '../../src/game/ai/AICollisionAvoidance';
import { VehiclePhysics } from '../../src/physics/VehiclePhysics';
import { resolveVehiclePair } from '../../src/physics/CollisionResolver';
import { VehicleConfig } from '../../src/vehicles/VehicleConfig';
import { CheckpointManager } from '../../src/game/race/CheckpointManager';

export const SIM_DT = 1 / 60;
export const AI_DECISION_INTERVAL = 0.06;

export const TRACK_DEFINITIONS: Record<string, TrackDefinition> = {
  'alpine-circuit': ALPINE_CIRCUIT_CONFIG,
  'desert-canyon': CANYON_DIABLO_CONFIG,
  'coastal-speedway': COASTAL_SPEEDWAY_CONFIG,
  'gp-technical': GP_TECHNICAL_CONFIG
};

const trackCache = new Map<string, Track>();

/** Builds (and caches) a headless Track instance for a circuit id. */
export function getTrack(trackId: keyof typeof TRACK_DEFINITIONS | string): Track {
  const cached = trackCache.get(trackId);
  if (cached) return cached;
  const def = TRACK_DEFINITIONS[trackId];
  if (!def) throw new Error(`Unknown track: ${trackId}`);
  const track = new Track(def);
  trackCache.set(trackId, track);
  return track;
}

/** Builds (and caches) the AIRacingLine for a circuit id. */
const lineCache = new Map<string, AIRacingLine>();
export function getRacingLine(trackId: string): AIRacingLine {
  const cached = lineCache.get(trackId);
  if (cached) return cached;
  const line = new AIRacingLine(getTrack(trackId).sampler);
  lineCache.set(trackId, line);
  return line;
}

export function collisionHalfWidth(physics: VehiclePhysics): number {
  return Math.max(0.85, physics.config.dimensions.width * 0.5);
}

export interface BarrierEvent {
  collided: boolean;
  impactSpeed: number;
}

/**
 * Advances a single vehicle one fixed physics tick against the track: ground metrics,
 * internal physics step, then barrier collision response. Mirrors PhysicsWorld.
 */
export function stepVehicleOnTrack(track: Track, physics: VehiclePhysics, dt: number = SIM_DT): BarrierEvent {
  const ground = track.queryGroundElevation(physics.position, false, physics.closestSampleIndex);
  if (ground.closestSampleIndex !== undefined) {
    physics.closestSampleIndex = ground.closestSampleIndex;
  }
  physics.setGroundMetrics(
    ground.height,
    ground.bankAngle,
    ground.pitchAngle,
    ground.surface,
    !ground.isRoad,
    ground.distance
  );
  physics.setTrackMetrics(ground.lateralDistance!, ground.halfRoadWidth!);
  physics.step(dt);

  const barrier = track.checkBoundaryCollision(
    physics.position,
    collisionHalfWidth(physics),
    physics.closestSampleIndex
  );
  if (!barrier.collided) return { collided: false, impactSpeed: 0 };

  const impactSpeed = physics.applyCollisionImpulse(barrier.normal, barrier.penetration);
  return { collided: true, impactSpeed };
}

export interface LapSimOptions {
  laps?: number;
  maxSeconds?: number;
  decisionInterval?: number;
  /** Extra distance allowance after the finish line before timing the lap (default 0). */
  lineTolerance?: number;
}

export interface LapSimResult {
  completedLaps: number;
  completed: boolean;
  lapTimes: number[];
  barrierContacts: number;
  barrierImpacts: number;
  maxBarrierImpact: number;
  offRoadTime: number;
  maxAbsLateral: number;
  maxLateralG: number;
  minSpeedKmh: number;
  maxSpeedKmh: number;
  teleports: number;
  maxStuckTime: number;
  nanDetected: boolean;
  lineDeviationMean: number;
  lineDeviationMax: number;
  totalTime: number;
  checkpointLaps: number;
}

/**
 * Drives a single AI-controlled car over complete laps of the circuit and records
 * physics, legality (on-road) and line-following telemetry.
 */
export function simulateLaps(
  track: Track,
  racingLine: AIRacingLine,
  physics: VehiclePhysics,
  controller: AIController,
  profile: AIDifficultyProfile,
  options: LapSimOptions = {}
): LapSimResult {
  const lapsWanted = options.laps ?? 2;
  const maxSeconds = options.maxSeconds ?? 240;
  const decisionInterval = options.decisionInterval ?? AI_DECISION_INTERVAL;
  const lineTolerance = options.lineTolerance ?? 0;

  const previousPosition = physics.position.clone();
  let previousDistance = physics.trackDistance;
  const lapTargetTravel = track.sampler.totalLength + lineTolerance;
  controller.setEnabled(true);

  const checkpoints = new CheckpointManager(track.checkpoints);

  let traveled = 0;
  let decisionTimer = 0;
  let stuckTime = 0;
  let lastLapTime = 0;
  let lineDeviationSum = 0;
  let lineDeviationMax = 0;
  let lineDeviationSamples = 0;
  let nanDetected = false;

  const result: LapSimResult = {
    completedLaps: 0,
    completed: false,
    lapTimes: [],
    barrierContacts: 0,
    barrierImpacts: 0,
    maxBarrierImpact: 0,
    offRoadTime: 0,
    maxAbsLateral: 0,
    maxLateralG: 0,
    minSpeedKmh: Infinity,
    maxSpeedKmh: 0,
    teleports: 0,
    maxStuckTime: 0,
    nanDetected: false,
    lineDeviationMean: 0,
    lineDeviationMax: 0,
    totalTime: 0,
    checkpointLaps: 0
  };

  const maxSteps = Math.round(maxSeconds / SIM_DT);
  const emptyNeighbours: NearbyVehicleInfo[] = [];

  for (let step = 0; step < maxSteps; step++) {
    decisionTimer += SIM_DT;
    if (decisionTimer >= decisionInterval) {
      decisionTimer = 0;
      controller.updateDecision(physics, racingLine, track.sampler, profile, emptyNeighbours, decisionInterval);
    }

    const event = stepVehicleOnTrack(track, physics, SIM_DT);
    if (event.collided) {
      result.barrierContacts++;
      if (event.impactSpeed > 0.5) {
        result.barrierImpacts++;
        result.maxBarrierImpact = Math.max(result.maxBarrierImpact, event.impactSpeed);
      }
    }

    // Progress along the circuit (unwrap the wrap-around at the finish line)
    let delta = physics.trackDistance - previousDistance;
    if (delta < -track.sampler.totalLength * 0.5) delta += track.sampler.totalLength;
    if (delta > track.sampler.totalLength * 0.5) delta -= track.sampler.totalLength;
    previousDistance = physics.trackDistance;
    traveled += delta;

    const time = (step + 1) * SIM_DT;
    const speed = physics.speedKmH;

    if (!Number.isFinite(physics.position.x) || !Number.isFinite(physics.position.z) ||
        !Number.isFinite(physics.forwardSpeed) || !Number.isFinite(physics.heading) ||
        !Number.isFinite(physics.position.y)) {
      nanDetected = true;
      break;
    }

    const lateral = Math.abs(physics.trackLateralDist);
    result.maxAbsLateral = Math.max(result.maxAbsLateral, lateral);
    result.maxLateralG = Math.max(result.maxLateralG, Math.abs(physics.lateralG));
    if (physics.isOffRoad) result.offRoadTime += SIM_DT;
    if (time > 1.0) result.minSpeedKmh = Math.min(result.minSpeedKmh, speed);
    result.maxSpeedKmh = Math.max(result.maxSpeedKmh, speed);

    if (physics.position.distanceTo(previousPosition) > 4.0) {
      result.teleports++;
    }
    previousPosition.copy(physics.position);

    if (physics.forwardSpeed < 2.0 && time > 0.5) {
      stuckTime += SIM_DT;
      result.maxStuckTime = Math.max(result.maxStuckTime, stuckTime);
    } else {
      stuckTime = 0;
    }

    // Deviation from the standard racing line (ignore the grid launch onto the line)
    if (time > 2.5) {
      const lineOffset = sampleLateralOffset(racingLine, physics.trackDistance);
      const deviation = Math.abs(physics.trackLateralDist - lineOffset);
      lineDeviationSum += deviation;
      lineDeviationMax = Math.max(lineDeviationMax, deviation);
      lineDeviationSamples++;
    }

    // Checkpoint / lap progression (same logic as the in-game race manager)
    const cp = checkpoints.updateVehiclePosition(physics.position);
    if (cp.valid && cp.isLapCompletion) {
      result.checkpointLaps++;
    }

    if (traveled >= lapTargetTravel) {
      // Lap 1 includes the short launch from the grid; later laps are flying laps
      const lapTime = result.lapTimes.length === 0 ? time : time - lastLapTime;
      result.lapTimes.push(lapTime);
      lastLapTime = time;
      result.completedLaps++;
      traveled -= track.sampler.totalLength;
      if (result.completedLaps >= lapsWanted) break;
    }

    result.totalTime = time;
  }

  result.completed = result.completedLaps >= lapsWanted;
  result.lineDeviationMean = lineDeviationSamples > 0 ? lineDeviationSum / lineDeviationSamples : 0;
  result.lineDeviationMax = lineDeviationMax;
  result.nanDetected = nanDetected;
  if (!Number.isFinite(result.minSpeedKmh)) result.minSpeedKmh = 0;

  return result;
}

/**
 * Pure-pursuit steering toward a point ahead on the track centerline.
 * Lets physics tests hold a lane while testing throttle/braking/gear behavior.
 */
export function centerlineSteer(track: Track, physics: VehiclePhysics, lookahead: number = 14): number {
  const target = track.sampler.getSampleAtDistance(physics.trackDistance + lookahead);
  const dx = target.position.x - physics.position.x;
  const dz = target.position.z - physics.position.z;
  const desired = Math.atan2(dx, dz);
  let err = desired - physics.heading;
  while (err > Math.PI) err -= Math.PI * 2;
  while (err < -Math.PI) err += Math.PI * 2;
  return Math.max(-1, Math.min(1, err * 2.4));
}

/** Returns the racing line lateral offset at a track distance. */
export function sampleLateralOffset(line: AIRacingLine, distance: number): number {
  const count = line.totalPoints;
  const wrapped = ((distance % line.totalLength) + line.totalLength) % line.totalLength;
  const exact = (wrapped / line.totalLength) * count;
  const i0 = Math.floor(exact) % count;
  const i1 = (i0 + 1) % count;
  const f = exact - Math.floor(exact);
  return line.points[i0].lateralOffset + (line.points[i1].lateralOffset - line.points[i0].lateralOffset) * f;
}

export interface FieldDriverSpec {
  name?: string;
  config: VehicleConfig;
  controller: AIController;
  profile: AIDifficultyProfile;
  /** Grid slot index (0 = pole). Defaults to the driver's order. */
  slot?: number;
}

export interface FieldDriverResult extends LapSimResult {
  name: string;
  vehicleCollisions: number;
}

export interface FieldSimOptions {
  laps?: number;
  maxSeconds?: number;
  decisionInterval?: number;
}

/**
 * Simulates a full field of AI cars sharing the circuit, including the same
 * inter-vehicle collision resolution used by PhysicsWorld.
 */
export function simulateField(
  track: Track,
  racingLine: AIRacingLine,
  drivers: FieldDriverSpec[],
  options: FieldSimOptions = {}
): FieldDriverResult[] {
  const lapsWanted = options.laps ?? 1;
  const maxSeconds = options.maxSeconds ?? 240;
  const decisionInterval = options.decisionInterval ?? AI_DECISION_INTERVAL;
  const totalLength = track.sampler.totalLength;

  interface CarState {
    spec: FieldDriverSpec;
    name: string;
    physics: VehiclePhysics;
    result: FieldDriverResult;
    previousPosition: import('three').Vector3;
    previousDistance: number;
    traveled: number;
    decisionTimer: number;
    stuckTime: number;
    lastLapTime: number;
    steps: number;
    lineDeviationSum: number;
    finished: boolean;
  }

  const cars: CarState[] = drivers.map((spec, idx) => {
    const physics = new VehiclePhysics(spec.config);
    const slot = track.startGrid.slots[(spec.slot ?? idx) % track.startGrid.slots.length];
    physics.setSpawn(slot.position, slot.heading);
    spec.controller.setEnabled(true);
    return {
      spec,
      name: spec.name ?? `driver-${idx + 1}`,
      physics,
      previousPosition: physics.position.clone(),
      previousDistance: physics.trackDistance,
      traveled: 0,
      decisionTimer: Math.random() * decisionInterval,
      stuckTime: 0,
      lastLapTime: 0,
      steps: 0,
      lineDeviationSum: 0,
      finished: false,
      result: {
        name: spec.name ?? `driver-${idx + 1}`,
        vehicleCollisions: 0,
        completedLaps: 0,
        completed: false,
        lapTimes: [],
        barrierContacts: 0,
        barrierImpacts: 0,
        maxBarrierImpact: 0,
        offRoadTime: 0,
        maxAbsLateral: 0,
        maxLateralG: 0,
        minSpeedKmh: Infinity,
        maxSpeedKmh: 0,
        teleports: 0,
        maxStuckTime: 0,
        nanDetected: false,
        lineDeviationMean: 0,
        lineDeviationMax: 0,
        totalTime: 0,
        checkpointLaps: 0
      }
    };
  });

  // Nearby-vehicle slots indexed the same way as the car list (self index passed explicitly)
  const neighbours: NearbyVehicleInfo[] = cars.map(() => ({
    position: new THREE.Vector3(),
    forwardSpeed: 0,
    distanceAlongTrack: 0,
    lateralDist: 0
  }));

  const checkpoints = cars.map(() => new CheckpointManager(track.checkpoints));
  const maxSteps = Math.round(maxSeconds / SIM_DT);
  let allFinished = false;

  for (let step = 0; step < maxSteps && !allFinished; step++) {
    const time = (step + 1) * SIM_DT;

    // 1. AI decisions (staggered per driver)
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (car.finished) continue;
      car.decisionTimer += SIM_DT;
      if (car.decisionTimer < decisionInterval) continue;
      car.decisionTimer = 0;

      for (let n = 0; n < cars.length; n++) {
        const other = cars[n].physics;
        neighbours[n].position.copy(other.position);
        neighbours[n].forwardSpeed = other.forwardSpeed;
        neighbours[n].distanceAlongTrack = other.trackDistance;
        neighbours[n].lateralDist = other.trackLateralDist;
      }
      car.spec.controller.updateDecision(
        car.physics,
        racingLine,
        track.sampler,
        car.spec.profile,
        neighbours,
        decisionInterval,
        i
      );
    }

    // 2. Physics + barrier collisions
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (car.finished) {
        car.physics.setInputs(0, 0.35, 0, false);
      }
      const event = stepVehicleOnTrack(track, car.physics, SIM_DT);
      if (event.collided) {
        car.result.barrierContacts++;
        if (event.impactSpeed > 0.5) {
          car.result.barrierImpacts++;
          car.result.maxBarrierImpact = Math.max(car.result.maxBarrierImpact, event.impactSpeed);
        }
      }
    }

    // 3. Inter-vehicle collision resolution
    let anyContact = false;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        if (cars[i].finished && cars[j].finished) continue;
        const severity = resolveVehiclePair(cars[i].physics, cars[j].physics);
        if (severity > 0) {
          anyContact = true;
          cars[i].result.vehicleCollisions++;
          cars[j].result.vehicleCollisions++;
        }
      }
    }
    if (anyContact) {
      // Separation may have nudged a car into a barrier; resolve again like PhysicsWorld
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        const barrier = track.checkBoundaryCollision(car.physics.position, collisionHalfWidth(car.physics), car.physics.closestSampleIndex);
        if (barrier.collided) {
          car.physics.applyCollisionImpulse(barrier.normal, barrier.penetration);
        }
      }
    }

    // 4. Telemetry & progression
    allFinished = true;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const phys = car.physics;
      const res = car.result;

      if (!Number.isFinite(phys.position.x) || !Number.isFinite(phys.position.z) || !Number.isFinite(phys.forwardSpeed)) {
        res.nanDetected = true;
        continue;
      }

      let delta = phys.trackDistance - car.previousDistance;
      if (delta < -totalLength * 0.5) delta += totalLength;
      if (delta > totalLength * 0.5) delta -= totalLength;
      car.previousDistance = phys.trackDistance;
      car.traveled += delta;

      if (!car.finished) {
        res.maxAbsLateral = Math.max(res.maxAbsLateral, Math.abs(phys.trackLateralDist));
        res.maxLateralG = Math.max(res.maxLateralG, Math.abs(phys.lateralG));
        if (phys.isOffRoad) res.offRoadTime += SIM_DT;
        if (time > 1.0) res.minSpeedKmh = Math.min(res.minSpeedKmh, phys.speedKmH);
        res.maxSpeedKmh = Math.max(res.maxSpeedKmh, phys.speedKmH);

        if (phys.position.distanceTo(car.previousPosition) > 4.0) res.teleports++;
        car.previousPosition.copy(phys.position);

        if (phys.forwardSpeed < 2.0 && time > 0.5) {
          car.stuckTime += SIM_DT;
          res.maxStuckTime = Math.max(res.maxStuckTime, car.stuckTime);
        } else {
          car.stuckTime = 0;
        }

        if (time > 2.5) {
          const deviation = Math.abs(phys.trackLateralDist - sampleLateralOffset(racingLine, phys.trackDistance));
          car.lineDeviationSum += deviation;
          res.lineDeviationMax = Math.max(res.lineDeviationMax, deviation);
          car.steps++;
        }

        const cp = checkpoints[i].updateVehiclePosition(phys.position);
        if (cp.valid && cp.isLapCompletion) res.checkpointLaps++;

        if (car.traveled >= totalLength) {
          const lapTime = res.lapTimes.length === 0 ? time : time - car.lastLapTime;
          res.lapTimes.push(lapTime);
          car.lastLapTime = time;
          res.totalTime = time;
          res.completedLaps++;
          car.traveled -= totalLength;
          if (res.completedLaps >= lapsWanted) {
            car.finished = true;
            res.completed = true;
          }
        }
      }

      if (!car.finished) allFinished = false;
    }
  }

  for (let i = 0; i < cars.length; i++) {
    const res = cars[i].result;
    if (!Number.isFinite(res.minSpeedKmh)) res.minSpeedKmh = 0;
    res.lineDeviationMean = cars[i].steps > 0 ? cars[i].lineDeviationSum / cars[i].steps : 0;
  }

  return cars.map((c) => c.result);
}
