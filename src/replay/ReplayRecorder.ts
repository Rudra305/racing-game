import * as THREE from 'three';
import { ReplayData, ReplayFrame, ReplayAIFrame } from './ReplayTypes';
import { VehiclePhysics } from '../physics/VehiclePhysics';

export class ReplayRecorder {
  private isRecording: boolean = false;
  private sampleTimer: number = 0;
  private readonly sampleInterval: number = 1.0 / 15.0; // 15 Hz sampling (~66.6 ms)
  private frames: ReplayFrame[] = [];
  private trackId: string = 'alpine-circuit';
  private vehicleId: string = 'sports_porsche_930';
  private lastSavedReplay: ReplayData | null = null;

  // Zero-allocation scratch math objects
  private readonly _euler = new THREE.Euler();
  private readonly _quat = new THREE.Quaternion();

  public startRecording(trackId: string, vehicleId: string): void {
    this.trackId = trackId;
    this.vehicleId = vehicleId;
    this.frames = [];
    this.sampleTimer = 0;
    this.isRecording = true;
  }

  public stopRecording(raceDuration: number): ReplayData | null {
    if (!this.isRecording && !this.lastSavedReplay) return null;
    this.isRecording = false;

    if (this.frames.length < 5) {
      // Too short to replay
      return null;
    }

    this.lastSavedReplay = {
      trackId: this.trackId,
      vehicleId: this.vehicleId,
      duration: Math.max(raceDuration, this.frames[this.frames.length - 1].time),
      frames: [...this.frames]
    };

    return this.lastSavedReplay;
  }

  public clear(): void {
    this.isRecording = false;
    this.frames = [];
    this.sampleTimer = 0;
  }

  public get hasReplay(): boolean {
    return this.lastSavedReplay !== null && this.lastSavedReplay.frames.length > 5;
  }

  public get latestReplay(): ReplayData | null {
    return this.lastSavedReplay;
  }

  public getRecordedData(): ReplayData | null {
    return this.lastSavedReplay;
  }

  /**
   * Called per tick during active racing state. Samples at 15 Hz.
   */
  public update(
    dt: number,
    currentTime: number,
    playerPhysics: VehiclePhysics,
    aiVehicles: VehiclePhysics[]
  ): void {
    if (!this.isRecording) return;

    this.sampleTimer += dt;
    if (this.sampleTimer < this.sampleInterval) return;
    this.sampleTimer = 0;

    const pos = playerPhysics.position;
    this._euler.set(-playerPhysics.roadPitchAngle, playerPhysics.heading, playerPhysics.roadBankAngle, 'YXZ');
    this._quat.setFromEuler(this._euler);

    const aiFrames: ReplayAIFrame[] = [];
    for (let i = 0; i < aiVehicles.length; i++) {
      const ai = aiVehicles[i];
      this._euler.set(-ai.roadPitchAngle, ai.heading, ai.roadBankAngle, 'YXZ');
      const aiQ = new THREE.Quaternion().setFromEuler(this._euler);
      aiFrames.push({
        id: i,
        px: ai.position.x,
        py: ai.position.y,
        pz: ai.position.z,
        qx: aiQ.x,
        qy: aiQ.y,
        qz: aiQ.z,
        qw: aiQ.w
      });
    }

    this.frames.push({
      time: currentTime,
      player: {
        px: pos.x,
        py: pos.y,
        pz: pos.z,
        qx: this._quat.x,
        qy: this._quat.y,
        qz: this._quat.z,
        qw: this._quat.w,
        speedKmH: playerPhysics.telemetry.speedKmH,
        steer: playerPhysics.steerAngle,
        wheelRot: playerPhysics.wheelRotation
      },
      ai: aiFrames
    });
  }
}
