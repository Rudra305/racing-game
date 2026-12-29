import * as THREE from 'three';
import { VehiclePhysics } from '../../physics/VehiclePhysics';
import { Vehicle } from '../../vehicles/Vehicle';
import { VehicleDefinition } from '../../vehicles/VehicleDefinition';
import { VehicleCustomization } from '../../vehicles/VehicleCustomization';

export type TimeAttackMedal = 'GOLD' | 'SILVER' | 'BRONZE' | null;

export interface TimeAttackMedalTargets {
  gold: number;
  silver: number;
  bronze: number;
}

export interface TimeAttackResult {
  laps: number[];
  bestLap: number;
  totalTime: number;
  previousBest: number;
  isNewBest: boolean;
  medal: TimeAttackMedal;
  medalTargets: TimeAttackMedalTargets;
}

interface TraceSample {
  t: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  progress: number;
}

interface LapTrace {
  time: number;
  samples: TraceSample[];
}

const STORAGE_PREFIX = 'racingGame.bestLapTrace.';
const SAMPLE_INTERVAL = 1 / 15;
const MAX_STORED_SAMPLES = 4000;
const MAX_SAMPLES_PER_LAP = 2400;

// Reference average lap speeds (m/s) for the medal tiers; a 1.5 km circuit lands near
// 44 s gold / 51 s silver / 62 s bronze, which matches the AI pace envelope.
const GOLD_AVG_SPEED = 34;
const SILVER_AVG_SPEED = 29;
const BRONZE_AVG_SPEED = 24;

/**
 * Solo time attack logic:
 * - records a 15 Hz trace of every lap from the player's physics state
 * - keeps the fastest lap trace as the ghost reference (persisted per circuit)
 * - drives a translucent ghost car at the reference lap's elapsed time
 * - computes a live delta (current lap time minus the reference time at the same
 *   distance covered since the lap start)
 * - grades the best lap against bronze / silver / gold targets
 */
export class TimeAttackSystem {
  public readonly container: THREE.Group = new THREE.Group();
  public currentDelta: number | null = null;
  public referenceBest: number = 0;
  public medalTargets: TimeAttackMedalTargets = { gold: 0, silver: 0, bronze: 0 };

  private ghost: Vehicle | null = null;
  private ghostMaterial: THREE.MeshBasicMaterial | null = null;

  private active: boolean = false;
  private storageKey: string = '';
  private trackLength: number = 1;
  private startingBest: number = 0;

  private reference: LapTrace | null = null;
  private trace: TraceSample[] = [];
  private traceLapStartDist: number = 0;
  private traceHasStart: boolean = false;
  private sampleTimer: number = 0;
  private lastRecordedTime: number = -1;

  private playbackCursor: number = 0;
  private lastGhostTime: number = -1;

  /** Rebuilds the translucent ghost car from the player's current vehicle selection. */
  public createGhost(definition: VehicleDefinition, customization: VehicleCustomization): void {
    if (this.ghost) {
      this.container.remove(this.ghost.group);
      this.ghost.dispose();
      this.ghost = null;
    }
    if (this.ghostMaterial) {
      this.ghostMaterial.dispose();
      this.ghostMaterial = null;
    }

    const material = new THREE.MeshBasicMaterial({
      color: 0x6fe3ff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.ghostMaterial = material;

    // isPlayer=false builds the procedural body synchronously (no async glTF swap)
    const ghost = new Vehicle(definition, customization, false);
    ghost.group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.material = material;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 2;
      }
    });
    ghost.group.visible = false;

    this.ghost = ghost;
    this.container.add(ghost.group);
  }

  /** Binds the system to a circuit and restores the stored ghost/PB for it. */
  public setTrack(trackId: string, lapLengthMeters: number, personalBestLap: number): void {
    this.storageKey = STORAGE_PREFIX + trackId;
    this.trackLength = Math.max(1, lapLengthMeters);
    this.startingBest = personalBestLap > 0 ? personalBestLap : 0;

    const stored = this.loadReference();
    this.reference = stored;
    this.referenceBest = stored ? stored.time : this.startingBest;

    const length = this.trackLength;
    this.medalTargets = {
      gold: length / GOLD_AVG_SPEED,
      silver: length / SILVER_AVG_SPEED,
      bronze: length / BRONZE_AVG_SPEED
    };

    this.clearLapState();
    this.currentDelta = null;
    this.setGhostVisible(false);
  }

  /** Called on every race restart. Keeps the stored ghost reference intact. */
  public reset(active: boolean): void {
    this.active = active;
    this.clearLapState();
    this.currentDelta = null;
    this.setGhostVisible(false);
  }

  /** Stops ghost playback and delta once the run is over. */
  public finishRun(): void {
    this.active = false;
    this.currentDelta = null;
    this.setGhostVisible(false);
  }

  private clearLapState(): void {
    this.trace = [];
    this.traceHasStart = false;
    this.sampleTimer = 0;
    this.lastRecordedTime = -1;
    this.playbackCursor = 0;
    this.lastGhostTime = -1;
  }

  /**
   * Fixed-step update while the player is racing. Records the current lap trace,
   * then positions the ghost and refreshes the live delta.
   */
  public update(dt: number, lapTime: number, physics: VehiclePhysics): void {
    if (!this.active) return;

    if (!this.traceHasStart) {
      this.traceHasStart = true;
      this.traceLapStartDist = physics.trackDistance;
    }

    this.sampleTimer += dt;
    const needsFirstSample = this.trace.length === 0;
    if ((needsFirstSample || this.sampleTimer >= SAMPLE_INTERVAL) && lapTime > this.lastRecordedTime) {
      this.sampleTimer = 0;
      this.recordSample(lapTime, physics);
    }

    this.updateGhost(lapTime);
    this.updateDelta();
  }

  /**
   * Called from the LAP_COMPLETED event with the finalized lap time. Promotes the lap
   * to the ghost reference and personal-best trace when it is the new fastest lap.
   */
  public onLapCompleted(lapTime: number, physics: VehiclePhysics): void {
    if (!this.active || !(lapTime > 0)) {
      this.clearLapState();
      return;
    }

    if (this.trace.length === 0 || lapTime > this.lastRecordedTime) {
      if (!this.traceHasStart) {
        this.traceHasStart = true;
        this.traceLapStartDist = physics.trackDistance;
      }
      this.recordSample(lapTime, physics);
    }

    const duration = Math.max(lapTime, this.trace.length > 0 ? this.trace[this.trace.length - 1].t : lapTime);
    const candidate: LapTrace = { time: duration, samples: this.trace };
    const isFaster = this.trace.length >= 5 && (!this.reference || duration < this.reference.time - 0.0005);

    if (isFaster) {
      this.reference = candidate;
      this.referenceBest = duration;
      this.persistReference();
    }

    this.clearLapState();
    this.currentDelta = null;
    this.setGhostVisible(false);
  }

  /** Builds the end-of-run summary from the completed lap times. */
  public buildResult(totalTime: number, lapTimes: number[], bestLapTime: number): TimeAttackResult {
    const laps = lapTimes.filter((t) => t > 0);
    const bestLap = bestLapTime > 0 ? bestLapTime : (laps.length > 0 ? Math.min(...laps) : 0);
    const previousBest = this.startingBest;
    const isNewBest = bestLap > 0 && (previousBest <= 0 || bestLap < previousBest);

    let medal: TimeAttackMedal = null;
    if (bestLap > 0 && this.medalTargets.gold > 0) {
      if (bestLap <= this.medalTargets.gold) medal = 'GOLD';
      else if (bestLap <= this.medalTargets.silver) medal = 'SILVER';
      else if (bestLap <= this.medalTargets.bronze) medal = 'BRONZE';
    }

    return {
      laps,
      bestLap,
      totalTime,
      previousBest,
      isNewBest,
      medal,
      medalTargets: { ...this.medalTargets }
    };
  }

  private recordSample(lapTime: number, physics: VehiclePhysics): void {
    if (this.trace.length >= MAX_SAMPLES_PER_LAP) return;
    const L = this.trackLength;
    const progress = (((physics.trackDistance - this.traceLapStartDist) % L) + L) % L;
    this.trace.push({
      t: lapTime,
      x: physics.position.x,
      y: physics.position.y,
      z: physics.position.z,
      heading: physics.heading,
      progress
    });
    this.lastRecordedTime = lapTime;
  }

  private updateGhost(lapTime: number): void {
    const ref = this.reference;
    const ghost = this.ghost;
    if (!ref || !ghost || ref.samples.length < 2 || lapTime < 0 || lapTime > ref.time) {
      this.setGhostVisible(false);
      return;
    }

    const samples = ref.samples;
    if (lapTime < this.lastGhostTime) {
      this.playbackCursor = 0;
    }
    this.lastGhostTime = lapTime;

    let i = this.playbackCursor;
    if (i > samples.length - 2) i = 0;
    while (i < samples.length - 2 && samples[i + 1].t <= lapTime) i++;
    if (samples[i].t > lapTime) i = 0;
    this.playbackCursor = i;

    const s0 = samples[i];
    const s1 = samples[Math.min(i + 1, samples.length - 1)];
    const span = s1.t - s0.t;
    const a = span > 1e-4 ? Math.max(0, Math.min(1, (lapTime - s0.t) / span)) : 1;

    ghost.group.position.set(
      s0.x + (s1.x - s0.x) * a,
      s0.y + (s1.y - s0.y) * a,
      s0.z + (s1.z - s0.z) * a
    );
    const dh = s1.heading - s0.heading;
    const wrapped = Math.atan2(Math.sin(dh), Math.cos(dh));
    ghost.group.rotation.set(0, s0.heading + wrapped * a, 0);
    ghost.group.visible = true;
  }

  private updateDelta(): void {
    const ref = this.reference;
    const cur = this.trace.length > 0 ? this.trace[this.trace.length - 1] : null;
    if (!ref || !cur || ref.samples.length < 2) {
      this.currentDelta = null;
      return;
    }

    if (cur.t < 0.3 || cur.progress < 0.5) {
      this.currentDelta = null;
      return;
    }

    const samples = ref.samples;
    const lastProgress = samples[samples.length - 1].progress;

    if (cur.progress <= lastProgress) {
      // First reference sample whose covered distance reaches the player's distance
      let lo = 0;
      let hi = samples.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].progress >= cur.progress) hi = mid;
        else lo = mid + 1;
      }
      const s1 = samples[lo];
      const s0 = samples[Math.max(0, lo - 1)];
      const span = s1.progress - s0.progress;
      const frac = span > 1e-4 ? Math.max(0, Math.min(1, (cur.progress - s0.progress) / span)) : 0;
      const refTime = s0.t + (s1.t - s0.t) * frac;
      this.currentDelta = Math.max(-30, Math.min(30, cur.t - refTime));
    } else {
      // Past the distance the ghost covered: the run is simply slower by the time gap
      const gap = cur.t - ref.time;
      this.currentDelta = gap > 0 ? Math.min(30, gap) : null;
    }
  }

  private setGhostVisible(visible: boolean): void {
    if (this.ghost) {
      this.ghost.group.visible = visible && this.active;
    }
  }

  private persistReference(): void {
    if (!this.reference) return;
    try {
      const payload = {
        time: Number(this.reference.time.toFixed(3)),
        samples: this.reference.samples.map((s) => [
          Number(s.t.toFixed(3)),
          Number(s.x.toFixed(2)),
          Number(s.y.toFixed(2)),
          Number(s.z.toFixed(2)),
          Number(s.heading.toFixed(4)),
          Number(s.progress.toFixed(2))
        ])
      };
      localStorage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      // Storage unavailable or full: the ghost still works for this session
    }
  }

  private loadReference(): LapTrace | null {
    try {
      if (!this.storageKey) return null;
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { time?: unknown; samples?: unknown };
      if (!parsed || typeof parsed.time !== 'number' || !isFinite(parsed.time) || parsed.time <= 0) return null;
      if (!Array.isArray(parsed.samples) || parsed.samples.length < 2 || parsed.samples.length > MAX_STORED_SAMPLES) return null;

      const samples: TraceSample[] = [];
      for (const row of parsed.samples) {
        if (!Array.isArray(row) || row.length < 6) continue;
        const nums = row.slice(0, 6).map(Number);
        if (nums.some((n) => !isFinite(n))) continue;
        samples.push({ t: nums[0], x: nums[1], y: nums[2], z: nums[3], heading: nums[4], progress: nums[5] });
      }
      if (samples.length < 2) return null;
      return { time: parsed.time, samples };
    } catch {
      return null;
    }
  }

  public dispose(): void {
    if (this.ghost) {
      this.container.remove(this.ghost.group);
      this.ghost.dispose();
      this.ghost = null;
    }
    if (this.ghostMaterial) {
      this.ghostMaterial.dispose();
      this.ghostMaterial = null;
    }
  }
}
