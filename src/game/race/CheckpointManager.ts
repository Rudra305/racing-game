import * as THREE from 'three';
import { Checkpoint } from '../../tracks/Checkpoint';

export interface CheckpointValidationResult {
  valid: boolean;
  isLapCompletion: boolean;
  checkpointIndex: number;
}

export class CheckpointManager {
  public currentCheckpoint: number = 0;
  public lastValidCheckpoint: number = 0;
  public totalCheckpoints: number;

  private checkpoints: Checkpoint[];
  private visitedIndices: Set<number> = new Set();
  private readonly _result: CheckpointValidationResult = {
    valid: false,
    isLapCompletion: false,
    checkpointIndex: -1
  };

  constructor(checkpoints: Checkpoint[]) {
    this.checkpoints = checkpoints;
    this.totalCheckpoints = checkpoints.length;
  }

  public reset(): void {
    this.currentCheckpoint = 0;
    this.lastValidCheckpoint = 0;
    this.visitedIndices.clear();
  }

  public setCheckpoints(checkpoints: Checkpoint[]): void {
    this.checkpoints = checkpoints;
    this.totalCheckpoints = checkpoints.length;
    this.reset();
  }

  public get nextCheckpoint(): number {
    return (this.currentCheckpoint + 1) % this.totalCheckpoints;
  }

  /**
   * Evaluates vehicle position against the next expected checkpoint only.
   * Checkpoints must be passed in order, and lingering near a gate cannot
   * re-trigger it, so cutting the course or driving backwards cannot register progress.
   */
  public updateVehiclePosition(position: THREE.Vector3): CheckpointValidationResult {
    if (this.totalCheckpoints === 0) {
      return this.setResult(false, false, -1);
    }

    const expected = this.nextCheckpoint;
    const cp = this.checkpoints[expected];
    if (!cp || !cp.isPassedByVehicle(position)) {
      return this.setResult(false, false, -1);
    }

    if (expected === 0) {
      // Reaching the start/finish gate again after visiting every intermediate gate = lap complete
      const required = this.totalCheckpoints - 1;
      if (this.visitedIndices.size < required) {
        return this.setResult(false, false, 0);
      }
      this.visitedIndices.clear();
      this.currentCheckpoint = 0;
      this.lastValidCheckpoint = 0;
      return this.setResult(true, true, 0);
    }

    this.visitedIndices.add(expected);
    this.currentCheckpoint = expected;
    this.lastValidCheckpoint = expected;
    return this.setResult(true, false, expected);
  }

  private setResult(valid: boolean, isLapCompletion: boolean, checkpointIndex: number): CheckpointValidationResult {
    this._result.valid = valid;
    this._result.isLapCompletion = isLapCompletion;
    this._result.checkpointIndex = checkpointIndex;
    return this._result;
  }
}
