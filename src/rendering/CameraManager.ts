import * as THREE from 'three';

export interface CameraConfig {
  distance: number;
  height: number;
  lookAhead: number;
  positionDamping: number;
  rotationDamping: number;
  minFov: number;
  maxFov: number;
}

export type CameraMode = 'CHASE_FAR' | 'CHASE_NEAR' | 'HOOD' | 'BUMPER';

export const CAMERA_MODE_ORDER: CameraMode[] = ['CHASE_FAR', 'CHASE_NEAR', 'HOOD', 'BUMPER'];

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  CHASE_FAR: 'Chase Far',
  CHASE_NEAR: 'Chase Close',
  HOOD: 'Hood',
  BUMPER: 'Bumper'
};

export function isCameraMode(value: unknown): value is CameraMode {
  return typeof value === 'string' && (CAMERA_MODE_ORDER as string[]).includes(value);
}

interface OnboardPreset {
  forwardOffset: number;
  height: number;
  lookAhead: number;
  fovOffset: number;
}

const ONBOARD_PRESETS: Record<'HOOD' | 'BUMPER', OnboardPreset> = {
  HOOD: { forwardOffset: 0.55, height: 1.12, lookAhead: 14, fovOffset: 2 },
  BUMPER: { forwardOffset: 2.45, height: 0.62, lookAhead: 14, fovOffset: 6 }
};

export class CameraManager {
  public readonly camera: THREE.PerspectiveCamera;
  private config: CameraConfig;
  public reducedMotion: boolean = false;

  private currentMode: CameraMode = 'CHASE_FAR';
  private lookBackTarget: boolean = false;
  private lookBackBlend: number = 0;

  // Persistent camera targets for smooth interpolation
  private currentLookAt: THREE.Vector3 = new THREE.Vector3();
  private isInitialized: boolean = false;

  // Dynamic feedback parameters
  private shakeIntensity: number = 0;
  private shakePhase: number = 0;
  private smoothedAccel: number = 0;
  private smoothedVehicleY: number = 0;

  // Zero runtime allocation scratch objects
  private readonly _idealPosition: THREE.Vector3 = new THREE.Vector3();
  private readonly _idealLookAt: THREE.Vector3 = new THREE.Vector3();
  private readonly _viewForward: THREE.Vector3 = new THREE.Vector3();
  private readonly _right: THREE.Vector3 = new THREE.Vector3();

  constructor(config: CameraConfig) {
    this.config = config;
    const aspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(config.minFov, aspect, 0.1, 1000);
    this.camera.position.set(0, config.height, config.distance);
  }

  public get mode(): CameraMode {
    return this.currentMode;
  }

  public setMode(mode: CameraMode): void {
    if (mode === this.currentMode) return;
    this.currentMode = mode;
    // Re-snap on the next update so the new vantage never swings through the car body
    this.isInitialized = false;
    this.shakeIntensity = 0;
  }

  public cycleMode(): CameraMode {
    const idx = CAMERA_MODE_ORDER.indexOf(this.currentMode);
    const next = CAMERA_MODE_ORDER[(idx + 1) % CAMERA_MODE_ORDER.length];
    this.setMode(next);
    return next;
  }

  /** Held look-back: swings the view 180 degrees around the car. */
  public set lookBack(active: boolean) {
    this.lookBackTarget = active;
  }

  public resize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  public addShake(intensity: number = 0.4): void {
    if (this.reducedMotion) return;
    this.shakeIntensity = Math.min(1.0, this.shakeIntensity + intensity);
  }

  /**
   * Updates the active camera mode. Chase modes keep the smooth follow lag, acceleration
   * setback and damped altitude tracking; hood/bumper modes ride rigidly with the car.
   * Look-back rotates the view direction around the vehicle for both families.
   */
  public update(
    delta: number,
    vehiclePosition: THREE.Vector3,
    vehicleHeading: number,
    speedNorm: number,
    acceleration: number,
    _curbVibration: number,
    minGroundY: number = 0
  ): void {
    // Smooth 0..1 look-back blend; the view yaw rotates around the car as it changes
    const lookBackGoal = this.lookBackTarget ? 1 : 0;
    this.lookBackBlend += (lookBackGoal - this.lookBackBlend) * (1 - Math.exp(-16.0 * delta));
    if (Math.abs(this.lookBackBlend - lookBackGoal) < 0.002) {
      this.lookBackBlend = lookBackGoal;
    }

    const viewYaw = vehicleHeading + Math.PI * this.lookBackBlend;
    this._viewForward.set(Math.sin(viewYaw), 0, Math.cos(viewYaw));
    this._right.set(Math.cos(vehicleHeading), 0, -Math.sin(vehicleHeading));

    const isOnboard = this.currentMode === 'HOOD' || this.currentMode === 'BUMPER';

    if (isOnboard) {
      this.updateOnboard(delta, vehiclePosition, speedNorm);
      return;
    }

    // 1. Dynamic Distance (Purely Horizontal Acceleration Setback / Forward Braking Push)
    // Zero vertical displacement: strictly along the view direction
    this.smoothedAccel += (acceleration - this.smoothedAccel) * Math.min(1.0, 8.0 * delta);
    const accelSetback = this.reducedMotion ? 0 : Math.max(-0.35, Math.min(0.45, this.smoothedAccel * 0.022));

    const isNear = this.currentMode === 'CHASE_NEAR';
    const baseDistance = isNear ? this.config.distance * 0.74 : this.config.distance;
    const baseHeight = isNear ? this.config.height * 0.86 : this.config.height;
    const effectiveDistance = baseDistance + accelSetback;

    // First frame initialization (also used after a mode switch or respawn)
    if (!this.isInitialized) {
      this.snapChase(vehiclePosition, effectiveDistance, baseHeight);
      this.updateFov(0, speedNorm, this.config.minFov, this.config.maxFov, true);
      return;
    }

    // 2. Heavily Damped Macro Altitude Tracking
    // Isolates camera completely from high-frequency road bumps, curbs, squat, and suspension dive.
    const yBlend = 1.0 - Math.exp(-2.8 * delta);
    this.smoothedVehicleY += (vehiclePosition.y - this.smoothedVehicleY) * yBlend;

    // 3. Compute Ideal Camera Position & Look-At (Stable Constant Height)
    this._idealPosition.set(
      vehiclePosition.x - this._viewForward.x * effectiveDistance,
      this.smoothedVehicleY + baseHeight,
      vehiclePosition.z - this._viewForward.z * effectiveDistance
    );

    this._idealLookAt.set(
      vehiclePosition.x + this._viewForward.x * this.config.lookAhead,
      this.smoothedVehicleY + 0.85,
      vehiclePosition.z + this._viewForward.z * this.config.lookAhead
    );

    // 4. Exponential Damping (Smooth follow without jitter)
    const posAlpha = 1 - Math.exp(-this.config.positionDamping * delta);
    const lookAlpha = 1 - Math.exp(-this.config.rotationDamping * delta);
    this.camera.position.lerp(this._idealPosition, posAlpha);
    this.currentLookAt.lerp(this._idealLookAt, lookAlpha);

    // 5. Impact Feedback (Strictly Lateral Horizontal Only — ZERO Vertical Displacement)
    this.applyLateralShake(delta);

    // 6. Camera Collision & Ground Clipping Prevention (Smooth Soft-Floor Clamping)
    const safetyFloor = minGroundY + 0.75;
    if (this.camera.position.y < safetyFloor) {
      const floorBlend = 1.0 - Math.exp(-5.0 * delta);
      this.camera.position.y += (safetyFloor - this.camera.position.y) * floorBlend;
    }

    this.camera.lookAt(this.currentLookAt);

    // 7. Dynamic Speed-Dependent Field of View
    this.updateFov(delta, speedNorm, this.config.minFov, this.config.maxFov);
  }

  private updateOnboard(delta: number, vehiclePosition: THREE.Vector3, speedNorm: number): void {
    const preset = ONBOARD_PRESETS[this.currentMode as 'HOOD' | 'BUMPER'];

    // Rigid mount point on the car body (no altitude smoothing, no ground clamp needed)
    this._idealPosition.set(
      vehiclePosition.x + this._viewForward.x * preset.forwardOffset,
      vehiclePosition.y + preset.height,
      vehiclePosition.z + this._viewForward.z * preset.forwardOffset
    );

    this._idealLookAt.set(
      vehiclePosition.x + this._viewForward.x * preset.lookAhead,
      vehiclePosition.y + preset.height * 0.92,
      vehiclePosition.z + this._viewForward.z * preset.lookAhead
    );

    if (!this.isInitialized) {
      this.camera.position.copy(this._idealPosition);
      this.currentLookAt.copy(this._idealLookAt);
      this.smoothedVehicleY = vehiclePosition.y;
      this.updateFov(0, speedNorm, this.config.minFov + preset.fovOffset, this.config.maxFov + preset.fovOffset, true);
      this.isInitialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-42.0 * delta);
      const lookAlpha = 1 - Math.exp(-34.0 * delta);
      this.camera.position.lerp(this._idealPosition, posAlpha);
      this.currentLookAt.lerp(this._idealLookAt, lookAlpha);
      this.updateFov(delta, speedNorm, this.config.minFov + preset.fovOffset, this.config.maxFov + preset.fovOffset);
    }

    // Impact jolt is scaled down on-board so bumps punch through without disorienting
    this.applyLateralShake(delta, 0.45);
    this.camera.lookAt(this.currentLookAt);
  }

  private applyLateralShake(delta: number, scale: number = 1.0): void {
    if (this.shakeIntensity > 0.01) {
      this.shakePhase += delta * 22.0;
      const shakeH = Math.sin(this.shakePhase) * this.shakeIntensity * 0.030 * scale;
      this.camera.position.x += this._right.x * shakeH;
      this.camera.position.z += this._right.z * shakeH;
      // Absolute invariant: camera.position.y is NEVER perturbed by shake or rumble
    }
    this.shakeIntensity *= Math.exp(-6.5 * delta);
  }

  private updateFov(delta: number, speedNorm: number, fovMin: number, fovMax: number, snap: boolean = false): void {
    if (snap) {
      this.camera.fov = fovMin;
      this.camera.updateProjectionMatrix();
      return;
    }
    const clamped = Math.min(1, Math.max(0, speedNorm));
    const targetFov = THREE.MathUtils.lerp(fovMin, fovMax, clamped);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      const blend = 1 - Math.exp(-7.5 * delta);
      this.camera.fov += (targetFov - this.camera.fov) * blend;
      this.camera.updateProjectionMatrix();
    }
  }

  private snapChase(vehiclePosition: THREE.Vector3, effectiveDistance: number, baseHeight: number): void {
    this.smoothedVehicleY = vehiclePosition.y;
    this._idealPosition.set(
      vehiclePosition.x - this._viewForward.x * effectiveDistance,
      this.smoothedVehicleY + baseHeight,
      vehiclePosition.z - this._viewForward.z * effectiveDistance
    );
    this._idealLookAt.set(
      vehiclePosition.x + this._viewForward.x * this.config.lookAhead,
      this.smoothedVehicleY + 0.85,
      vehiclePosition.z + this._viewForward.z * this.config.lookAhead
    );
    this.camera.position.copy(this._idealPosition);
    this.currentLookAt.copy(this._idealLookAt);
    this.camera.lookAt(this.currentLookAt);
    this.isInitialized = true;
  }

  /**
   * Resets camera instantaneously behind vehicle (e.g. on respawn or race start)
   */
  public resetToVehicle(vehiclePosition: THREE.Vector3, vehicleHeading: number): void {
    this.lookBackTarget = false;
    this.lookBackBlend = 0;
    this.shakeIntensity = 0;
    this.isInitialized = false;

    this._viewForward.set(Math.sin(vehicleHeading), 0, Math.cos(vehicleHeading));
    this._right.set(Math.cos(vehicleHeading), 0, -Math.sin(vehicleHeading));

    if (this.currentMode === 'HOOD' || this.currentMode === 'BUMPER') {
      const preset = ONBOARD_PRESETS[this.currentMode];
      this.camera.position.set(
        vehiclePosition.x + this._viewForward.x * preset.forwardOffset,
        vehiclePosition.y + preset.height,
        vehiclePosition.z + this._viewForward.z * preset.forwardOffset
      );
      this.currentLookAt.set(
        vehiclePosition.x + this._viewForward.x * preset.lookAhead,
        vehiclePosition.y + preset.height * 0.92,
        vehiclePosition.z + this._viewForward.z * preset.lookAhead
      );
      this.camera.lookAt(this.currentLookAt);
      this.camera.fov = this.config.minFov + preset.fovOffset;
    } else {
      const isNear = this.currentMode === 'CHASE_NEAR';
      const baseDistance = isNear ? this.config.distance * 0.74 : this.config.distance;
      const baseHeight = isNear ? this.config.height * 0.86 : this.config.height;
      this.snapChase(vehiclePosition, baseDistance, baseHeight);
      this.camera.fov = this.config.minFov;
    }

    this.camera.updateProjectionMatrix();
    this.isInitialized = true;
  }
}
