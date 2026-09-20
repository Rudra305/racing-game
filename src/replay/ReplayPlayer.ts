import * as THREE from 'three';
import { ReplayData, ReplayCameraMode } from './ReplayTypes';
import { Vehicle } from '../vehicles/Vehicle';
import { AISystem } from '../game/ai/AISystem';

export class ReplayPlayer {
  private data: ReplayData | null = null;
  public currentTime: number = 0;
  public playbackSpeed: number = 1.0;
  public isPlaying: boolean = false;
  public cameraMode: ReplayCameraMode = 'TV';

  // Scratch objects for zero-allocation interpolation
  private readonly _pA = new THREE.Vector3();
  private readonly _pB = new THREE.Vector3();
  private readonly _pOut = new THREE.Vector3();
  private readonly _qA = new THREE.Quaternion();
  private readonly _qB = new THREE.Quaternion();
  private readonly _qOut = new THREE.Quaternion();
  private readonly _camTarget = new THREE.Vector3();
  private readonly _camOffset = new THREE.Vector3();

  // TV Camera state
  private tvCameraPositions: THREE.Vector3[] = [];
  private currentTvIndex: number = 0;
  private tvCamPos = new THREE.Vector3();

  public load(data: ReplayData): void {
    this.data = data;
    this.currentTime = 0;
    this.isPlaying = true;
    this.playbackSpeed = 1.0;
    this.generateTvCameraPositions();
  }

  private generateTvCameraPositions(): void {
    if (!this.data || this.data.frames.length === 0) return;
    this.tvCameraPositions = [];

    // Sample camera vantage points every ~150m along recorded path
    let lastPoint = new THREE.Vector3(
      this.data.frames[0].player.px,
      this.data.frames[0].player.py,
      this.data.frames[0].player.pz
    );

    this.tvCameraPositions.push(
      new THREE.Vector3(lastPoint.x + 18, lastPoint.y + 7, lastPoint.z + 18)
    );

    for (let i = 1; i < this.data.frames.length; i++) {
      const f = this.data.frames[i];
      const curPoint = new THREE.Vector3(f.player.px, f.player.py, f.player.pz);
      if (curPoint.distanceTo(lastPoint) > 130) {
        // Place a camera post elevated 6m to 9m and offset 20m perpendicular
        const dir = curPoint.clone().sub(lastPoint).normalize();
        const perp = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(22);
        const camPos = curPoint.clone().add(perp);
        camPos.y += 8;
        this.tvCameraPositions.push(camPos);
        lastPoint = curPoint;
      }
    }
  }

  public play(): void {
    this.isPlaying = true;
  }

  public pause(): void {
    this.isPlaying = false;
  }

  public togglePlay(): boolean {
    this.isPlaying = !this.isPlaying;
    return this.isPlaying;
  }

  public restart(): void {
    this.currentTime = 0;
    this.isPlaying = true;
  }

  public seek(time: number): void {
    if (!this.data) return;
    this.currentTime = Math.max(0, Math.min(this.data.duration, time));
  }

  public setSpeed(speed: number): void {
    this.playbackSpeed = speed;
  }

  public setCameraMode(mode: ReplayCameraMode): void {
    this.cameraMode = mode;
  }

  public stop(): void {
    this.isPlaying = false;
  }

  public get playbackTime(): number {
    return this.currentTime;
  }

  public get duration(): number {
    return this.data ? this.data.duration : 0;
  }

  public get progress(): number {
    if (!this.data || this.data.duration <= 0) return 0;
    return Math.min(1.0, this.currentTime / this.data.duration);
  }

  /**
   * Updates replay playback, interpolates player and AI transforms, and positions the camera.
   */
  public update(
    dt: number,
    camera: THREE.Camera,
    playerVehicle: Vehicle,
    aiSystem: AISystem
  ): boolean {
    if (!this.data || this.data.frames.length < 2) return false;

    if (this.isPlaying) {
      this.currentTime += dt * this.playbackSpeed;
      if (this.currentTime >= this.data.duration) {
        this.currentTime = this.data.duration;
        this.isPlaying = false;
      }
    }

    // 1. Locate surrounding frames
    const frames = this.data.frames;
    let idx0 = 0;
    let idx1 = frames.length - 1;

    for (let i = 0; i < frames.length - 1; i++) {
      if (frames[i + 1].time >= this.currentTime) {
        idx0 = i;
        idx1 = i + 1;
        break;
      }
    }

    const f0 = frames[idx0];
    const f1 = frames[idx1];
    const range = f1.time - f0.time;
    const alpha = range > 0.0001 ? Math.max(0, Math.min(1, (this.currentTime - f0.time) / range)) : 0;

    // 2. Interpolate Player Transform
    this._pA.set(f0.player.px, f0.player.py, f0.player.pz);
    this._pB.set(f1.player.px, f1.player.py, f1.player.pz);
    this._pOut.lerpVectors(this._pA, this._pB, alpha);

    this._qA.set(f0.player.qx, f0.player.qy, f0.player.qz, f0.player.qw);
    this._qB.set(f1.player.qx, f1.player.qy, f1.player.qz, f1.player.qw);
    this._qOut.slerpQuaternions(this._qA, this._qB, alpha);

    playerVehicle.group.position.copy(this._pOut);
    playerVehicle.group.quaternion.copy(this._qOut);

    // 3. Interpolate AI Vehicles
    if (aiSystem && aiSystem.opponents) {
      for (let aiIdx = 0; aiIdx < aiSystem.opponents.length; aiIdx++) {
        const opp = aiSystem.opponents[aiIdx];
        const aiF0 = f0.ai.find(a => a.id === aiIdx);
        const aiF1 = f1.ai.find(a => a.id === aiIdx);

        if (aiF0 && aiF1) {
          this._pA.set(aiF0.px, aiF0.py, aiF0.pz);
          this._pB.set(aiF1.px, aiF1.py, aiF1.pz);
          opp.vehicle.group.position.lerpVectors(this._pA, this._pB, alpha);

          this._qA.set(aiF0.qx, aiF0.qy, aiF0.qz, aiF0.qw);
          this._qB.set(aiF1.qx, aiF1.qy, aiF1.qz, aiF1.qw);
          opp.vehicle.group.quaternion.slerpQuaternions(this._qA, this._qB, alpha);
        }
      }
    }

    // 4. Position & Orient Camera based on Camera Mode
    this.updateCamera(dt, camera, this._pOut, this._qOut);

    return true;
  }

  private updateCamera(
    _dt: number,
    camera: THREE.Camera,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion
  ): void {
    if (this.cameraMode === 'CHASE') {
      // Third-person smooth chase cam
      this._camOffset.set(0, 2.5, -6.5).applyQuaternion(playerQuat);
      camera.position.copy(playerPos).add(this._camOffset);
      this._camTarget.copy(playerPos).add(new THREE.Vector3(0, 1.2, 0));
      camera.lookAt(this._camTarget);
    } else if (this.cameraMode === 'HOOD') {
      // Hood / Bumper camera
      this._camOffset.set(0, 1.1, 0.4).applyQuaternion(playerQuat);
      camera.position.copy(playerPos).add(this._camOffset);
      const forward = new THREE.Vector3(0, 0, 15).applyQuaternion(playerQuat);
      camera.lookAt(playerPos.clone().add(forward));
    } else {
      // TV / Cinematic Trackside Broadcast Camera
      if (this.tvCameraPositions.length > 0) {
        const curCam = this.tvCameraPositions[this.currentTvIndex];
        const dist = curCam.distanceTo(playerPos);

        // If car drove past or too far, switch to next trackside vantage point
        if (dist > 140) {
          // Find closest next TV camera post ahead of the car
          let bestIdx = this.currentTvIndex;
          let bestDist = Infinity;
          for (let i = 0; i < this.tvCameraPositions.length; i++) {
            const d = this.tvCameraPositions[i].distanceTo(playerPos);
            if (d < bestDist && d > 20) {
              bestDist = d;
              bestIdx = i;
            }
          }
          this.currentTvIndex = bestIdx;
        }

        const targetCamPos = this.tvCameraPositions[this.currentTvIndex];
        this.tvCamPos.lerp(targetCamPos, 0.1);
        camera.position.copy(this.tvCamPos);
        this._camTarget.copy(playerPos).add(new THREE.Vector3(0, 1.0, 0));
        camera.lookAt(this._camTarget);
      } else {
        // Fallback to chase
        this._camOffset.set(0, 3.5, -9.0).applyQuaternion(playerQuat);
        camera.position.copy(playerPos).add(this._camOffset);
        camera.lookAt(playerPos);
      }
    }
  }
}
