import * as THREE from 'three';
import { VehiclePhysics } from './VehiclePhysics';
import { Track } from '../tracks/Track';
import { resolveVehiclePair } from './CollisionResolver';

/** Receives normalized impact severity in [0..1] for camera shake and audio feedback. */
export type ImpactCallback = (severity: number) => void;

const MIN_IMPACT_SPEED = 1.2;   // m/s normal closing speed below which contacts are silent scrapes
const IMPACT_FULL_SPEED = 16.0; // m/s mapped to severity 1.0
const IMPACT_COOLDOWN = 0.25;   // seconds between reported impacts (prevents scrape spam)

function collisionHalfWidth(vehicle: VehiclePhysics): number {
  return Math.max(0.85, (vehicle.config.dimensions?.width ?? 1.9) * 0.5);
}

export class PhysicsWorld {
  private track: Track;
  private vehiclePhysics: VehiclePhysics;
  private aiVehicles: VehiclePhysics[] = [];
  private onImpact?: ImpactCallback;
  private onAIContact?: ImpactCallback;
  private isCollisionDebugEnabled: boolean = false;
  private collisionDebugMesh: THREE.Mesh | null = null;
  private playerImpactCooldown: number = 0;
  private aiContactCooldown: number = 0;
  private lastBarrierCollided: boolean = false;

  // Pre-allocated scratch objects for zero-allocation performance
  private _allCars: VehiclePhysics[] = [];

  constructor(
    track: Track,
    vehiclePhysics: VehiclePhysics,
    onImpact?: ImpactCallback,
    onAIContact?: ImpactCallback
  ) {
    this.track = track;
    this.vehiclePhysics = vehiclePhysics;
    this.onImpact = onImpact;
    this.onAIContact = onAIContact;
  }

  public setTrack(track: Track): void {
    this.track = track;
  }

  public setImpactCallback(cb: ImpactCallback): void {
    this.onImpact = cb;
  }

  public addAIVehicle(vehicle: VehiclePhysics): void {
    this.aiVehicles.push(vehicle);
  }

  public clearAIVehicles(): void {
    this.aiVehicles = [];
  }

  private queryAndSetGround(vehicle: VehiclePhysics): void {
    const ground = this.track.queryGroundElevation(
      vehicle.position,
      false,
      vehicle.closestSampleIndex
    );
    if (ground.closestSampleIndex !== undefined) {
      vehicle.closestSampleIndex = ground.closestSampleIndex;
    }
    vehicle.setGroundMetrics(
      ground.height,
      ground.bankAngle,
      ground.pitchAngle,
      ground.surface,
      !ground.isRoad,
      ground.distance
    );
    vehicle.setTrackMetrics(
      ground.lateralDistance !== undefined ? ground.lateralDistance : this.track.lastLateralDistance,
      ground.halfRoadWidth !== undefined ? ground.halfRoadWidth : this.track.halfRoadWidth
    );
  }

  /** Applies barrier collision response and returns the raw impact speed (m/s). */
  private resolveBarrier(vehicle: VehiclePhysics): number {
    const barrier = this.track.checkBoundaryCollision(
      vehicle.position,
      collisionHalfWidth(vehicle),
      vehicle.closestSampleIndex
    );
    this.lastBarrierCollided = barrier.collided;
    if (!barrier.collided) return 0;
    return vehicle.applyCollisionImpulse(barrier.normal, barrier.penetration);
  }

  public step(dt: number): void {
    if (this.playerImpactCooldown > 0) {
      this.playerImpactCooldown -= dt;
    }
    if (this.aiContactCooldown > 0) {
      this.aiContactCooldown -= dt;
    }
    let playerImpactSpeed = 0;
    let aiContactSpeed = 0;
    let playerCollidedWithBarrier = false;

    // 1. Step Player Vehicle Ground Metrics, Physics & Barrier Collision
    this.queryAndSetGround(this.vehiclePhysics);
    this.vehiclePhysics.step(dt);
    const playerBarrierSpeed = this.resolveBarrier(this.vehiclePhysics);
    playerCollidedWithBarrier = this.lastBarrierCollided;
    playerImpactSpeed = Math.max(playerImpactSpeed, playerBarrierSpeed);

    // 2. Step AI Opponents Ground Metrics, Physics & Barrier Collision
    for (const ai of this.aiVehicles) {
      this.queryAndSetGround(ai);
      ai.step(dt);
      this.resolveBarrier(ai);
    }

    // 3. Inter-Vehicle Collision Resolution (oriented two-circle bodies)
    this._allCars.length = 0;
    this._allCars.push(this.vehiclePhysics);
    for (let k = 0; k < this.aiVehicles.length; k++) {
      this._allCars.push(this.aiVehicles[k]);
    }
    const n = this._allCars.length;
    let hadVehicleContact = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const severity = resolveVehiclePair(this._allCars[i], this._allCars[j]);
        if (severity > 0) {
          hadVehicleContact = true;
          if (i === 0) {
            playerImpactSpeed = Math.max(playerImpactSpeed, severity);
          } else {
            aiContactSpeed = Math.max(aiContactSpeed, severity);
          }
        }
      }
    }

    // 4. Vehicle-to-vehicle separation can push a car into a barrier: resolve that too.
    if (hadVehicleContact) {
      for (let i = 0; i < n; i++) {
        const car = this._allCars[i];
        const speed = this.resolveBarrier(car);
        if (i === 0) {
          playerImpactSpeed = Math.max(playerImpactSpeed, speed);
        }
      }
    }

    // 5. Report normalized impact once per contact event (debounced so scrapes don't spam)
    if (playerImpactSpeed >= MIN_IMPACT_SPEED && this.playerImpactCooldown <= 0 && this.onImpact) {
      this.playerImpactCooldown = IMPACT_COOLDOWN;
      const normalized = Math.max(0.08, Math.min(1.0, playerImpactSpeed / IMPACT_FULL_SPEED));
      this.onImpact(normalized);
    }

    // AI-vs-AI contact: softer, longer-debounced impact cue so midfield fights are audible
    if (aiContactSpeed >= MIN_IMPACT_SPEED && this.aiContactCooldown <= 0 && this.onAIContact) {
      this.aiContactCooldown = IMPACT_COOLDOWN * 2;
      const normalized = Math.max(0.06, Math.min(0.5, (aiContactSpeed / IMPACT_FULL_SPEED) * 0.6));
      this.onAIContact(normalized);
    }

    // Collision debug mesh
    if (this.collisionDebugMesh) {
      if (playerCollidedWithBarrier) {
        this.collisionDebugMesh.position.copy(this.vehiclePhysics.position);
        this.collisionDebugMesh.visible = true;
      } else {
        this.collisionDebugMesh.visible = false;
      }
    }
  }

  public toggleCollisionDebug(scene: THREE.Scene): boolean {
    this.isCollisionDebugEnabled = !this.isCollisionDebugEnabled;

    if (this.isCollisionDebugEnabled) {
      if (!this.collisionDebugMesh) {
        const geo = new THREE.SphereGeometry(1.2, 12, 12);
        const mat = new THREE.MeshBasicMaterial({ color: 0xff3333, wireframe: true });
        this.collisionDebugMesh = new THREE.Mesh(geo, mat);
        scene.add(this.collisionDebugMesh);
      }
      this.collisionDebugMesh.visible = true;
    } else if (this.collisionDebugMesh) {
      this.collisionDebugMesh.visible = false;
    }

    return this.isCollisionDebugEnabled;
  }
}
