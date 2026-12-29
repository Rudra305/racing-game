import {
  ProgressionData,
  RaceRewardResult,
  PersonalBestRecord,
  CareerStats,
  UserAccessibilitySettings,
  UNLOCK_MILESTONES
} from './ProgressionTypes';
import { AIDifficultyLevel } from '../game/race/RaceConfig';
import { canonicalTrackId, getCareerDifficulty } from './CareerLadder';

const STORAGE_KEY = 'apex_racer_progression_v1';
/** Flat XP needed for every driver level; one completed circuit always earns at least a level. */
export const XP_PER_LEVEL = 700;
/** First-time circuit completion bonus (applied on top of the difficulty multiplier). */
export const CIRCUIT_COMPLETION_XP = 600;
export const CIRCUIT_COMPLETION_CREDITS = 600;

export class ProgressionManager {
  private static instance: ProgressionManager | null = null;
  private data: ProgressionData;
  private listeners: Array<(data: ProgressionData) => void> = [];

  private constructor() {
    this.data = this.loadData();
  }

  public static getInstance(): ProgressionManager {
    if (!this.instance) {
      this.instance = new ProgressionManager();
    }
    return this.instance;
  }

  private getDefaultData(): ProgressionData {
    return {
      version: 1,
      playerLevel: 1,
      xp: 0,
      credits: 1000,
      unlockedVehicles: ['sports_porsche_930', 'rally_subaru_22b', 'suv_ford_f150_raptor'],
      unlockedTracks: ['alpine-circuit'],
      completedTracks: [],
      personalBests: {},
      stats: {
        racesCompleted: 0,
        wins: 0,
        podiums: 0,
        totalRaceTime: 0,
        totalDistanceMeters: 0,
        favoriteVehicleId: 'sports_porsche_930',
        favoriteTrackId: 'alpine-circuit',
        highestDifficultyWon: 'NONE',
        cleanRaces: 0,
        vehicleUsage: {},
        trackUsage: {}
      },
      settings: {
        reducedMotion: false,
        reducedMotionExplicit: false,
        masterVolume: 0.85,
        engineVolume: 0.90
      },
      debugUnlockAll: false
    };
  }

  private loadData(): ProgressionData {
    if (typeof window === 'undefined' || !window.localStorage) {
      return this.getDefaultData();
    }

    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const defaults = this.getDefaultData();
        this.saveData(defaults);
        return defaults;
      }

      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1) {
        console.warn('[ProgressionManager] Outdated or invalid schema version. Resetting with defaults.');
        const defaults = this.getDefaultData();
        this.saveData(defaults);
        return defaults;
      }

      // Merge with default schema structure to protect against missing fields
      const defaults = this.getDefaultData();
      return {
        ...defaults,
        ...parsed,
        stats: { ...defaults.stats, ...(parsed.stats || {}) },
        settings: { ...defaults.settings, ...(parsed.settings || {}) },
        unlockedVehicles: Array.isArray(parsed.unlockedVehicles) ? parsed.unlockedVehicles : defaults.unlockedVehicles,
        unlockedTracks: Array.isArray(parsed.unlockedTracks) ? parsed.unlockedTracks : defaults.unlockedTracks,
        completedTracks: Array.isArray(parsed.completedTracks) ? parsed.completedTracks : defaults.completedTracks,
        personalBests: parsed.personalBests || {}
      };
    } catch (err) {
      console.warn('[ProgressionManager] Failed to parse progression storage, recovering with default profile:', err);
      const defaults = this.getDefaultData();
      this.saveData(defaults);
      return defaults;
    }
  }

  private saveData(dataToSave: ProgressionData = this.data): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dataToSave));
    } catch (err) {
      console.warn('[ProgressionManager] Failed to persist data to localStorage:', err);
    }
  }

  public getData(): Readonly<ProgressionData> {
    return this.data;
  }

  public onUpdated(listener: (data: ProgressionData) => void): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx !== -1) this.listeners.splice(idx, 1);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.data);
      } catch (e) {
        console.error('[ProgressionManager] Error in listener callback:', e);
      }
    }
  }

  public getRequiredXpForNextLevel(_level: number = this.data.playerLevel): number {
    return XP_PER_LEVEL;
  }

  /** AI difficulty the player should face on a circuit for their current career progress. */
  public getCareerDifficulty(trackId: string): AIDifficultyLevel {
    return getCareerDifficulty(trackId, this.data.completedTracks);
  }

  public isCircuitCompleted(trackId: string): boolean {
    return this.data.completedTracks.includes(canonicalTrackId(trackId));
  }

  public getCompletedCircuitCount(): number {
    return this.data.completedTracks.length;
  }

  public isVehicleUnlocked(vehicleId: string): boolean {
    if (this.data.debugUnlockAll) return true;
    return this.data.unlockedVehicles.includes(vehicleId);
  }

  public isTrackUnlocked(trackId: string): boolean {
    if (this.data.debugUnlockAll) return true;
    // Canonicalize track IDs
    const id = canonicalTrackId(trackId);
    return this.data.unlockedTracks.includes(id);
  }

  public getVehicleUnlockRequirement(vehicleId: string): string | null {
    if (this.isVehicleUnlocked(vehicleId)) return null;
    for (const milestone of UNLOCK_MILESTONES) {
      if (milestone.vehicleIds && milestone.vehicleIds.includes(vehicleId)) {
        return `Reach Level ${milestone.level}`;
      }
    }
    return 'Reach Higher Driver Level';
  }

  public getTrackUnlockRequirement(trackId: string): string | null {
    const id = canonicalTrackId(trackId);
    if (this.isTrackUnlocked(id)) return null;
    for (const milestone of UNLOCK_MILESTONES) {
      if (milestone.trackIds && milestone.trackIds.includes(id)) {
        return `Reach Level ${milestone.level}`;
      }
    }
    return 'Reach Higher Driver Level';
  }

  public getPersonalBest(trackId: string): PersonalBestRecord | null {
    const id = canonicalTrackId(trackId);
    return this.data.personalBests[id] || null;
  }

  /**
   * Records a faster solo lap (Time Attack) without touching race rewards or career completion.
   * Returns true when the lap time improved the stored personal best.
   */
  public recordPersonalBestLap(trackId: string, bestLapTime: number): boolean {
    if (!(bestLapTime > 0) || !isFinite(bestLapTime)) return false;
    const id = canonicalTrackId(trackId);
    const existing = this.data.personalBests[id];
    if (existing && existing.bestLap > 0 && existing.bestLap <= bestLapTime) {
      return false;
    }
    const today = new Date().toISOString().split('T')[0];
    if (existing) {
      existing.bestLap = bestLapTime;
      existing.date = today;
    } else {
      this.data.personalBests[id] = { bestLap: bestLapTime, bestTotalTime: 0, date: today };
    }
    this.saveData();
    this.notify();
    return true;
  }

  public toggleDebugUnlockAll(): boolean {
    this.data.debugUnlockAll = !this.data.debugUnlockAll;
    this.saveData();
    this.notify();
    return this.data.debugUnlockAll;
  }

  public updateAccessibilitySettings(settings: Partial<UserAccessibilitySettings>): void {
    const patch: Partial<UserAccessibilitySettings> = { ...settings };
    if (patch.reducedMotion !== undefined && patch.reducedMotionExplicit === undefined) {
      patch.reducedMotionExplicit = true;
    }
    this.data.settings = { ...this.data.settings, ...patch };
    this.saveData();
    this.notify();
  }

  /**
   * Evaluates race results, computes XP/Credits, updates PBs and unlocks.
   */
  public evaluateRaceRewards(params: {
    finishingPosition: number;
    totalLaps: number;
    totalTime: number;
    bestLapTime: number;
    trackId: string;
    vehicleId: string;
    difficulty: AIDifficultyLevel;
    wallCollisions?: number;
    trackDistanceMeters?: number;
  }): RaceRewardResult {
    const {
      finishingPosition,
      totalTime,
      bestLapTime,
      trackId,
      vehicleId,
      difficulty,
      wallCollisions = 0,
      trackDistanceMeters = 3000
    } = params;

    const canonicalId = canonicalTrackId(trackId);

    // 1. Calculate Base Rewards
    let baseXP = 150;
    let baseCredits = 300;

    // Podium Bonus
    if (finishingPosition === 1) {
      baseXP += 350;
      baseCredits += 700;
    } else if (finishingPosition === 2) {
      baseXP += 200;
      baseCredits += 400;
    } else if (finishingPosition === 3) {
      baseXP += 100;
      baseCredits += 200;
    }

    // Clean Race Bonus (<= 1 minor collision)
    const cleanRaceBonus = wallCollisions <= 1;
    if (cleanRaceBonus) {
      baseXP += 100;
      baseCredits += 150;
    }

    // Difficulty Multiplier
    let diffMult = 1.0;
    if (difficulty === AIDifficultyLevel.EASY) diffMult = 0.8;
    else if (difficulty === AIDifficultyLevel.HARD) diffMult = 1.3;
    else if (difficulty === AIDifficultyLevel.EXPERT) diffMult = 1.6;

    // First finish on a circuit completes it: flat bonus so every completed circuit
    // advances exactly one driver level and unlocks the next circuit on the ladder.
    const completedCircuit = totalTime > 0 && !this.data.completedTracks.includes(canonicalId);
    const bonusXP = completedCircuit ? CIRCUIT_COMPLETION_XP : 0;
    const bonusCredits = completedCircuit ? CIRCUIT_COMPLETION_CREDITS : 0;
    if (completedCircuit) {
      this.data.completedTracks.push(canonicalId);
    }

    const earnedXP = Math.round(baseXP * diffMult) + bonusXP;
    const earnedCredits = Math.round(baseCredits * diffMult) + bonusCredits;

    const oldLevel = this.data.playerLevel;
    this.data.xp += earnedXP;
    this.data.credits += earnedCredits;

    // 2. Process Level-Ups and Unlocks
    let leveledUp = false;
    const newUnlockedVehicles: string[] = [];
    const newUnlockedTracks: string[] = [];

    while (this.data.xp >= this.getRequiredXpForNextLevel(this.data.playerLevel)) {
      this.data.xp -= this.getRequiredXpForNextLevel(this.data.playerLevel);
      this.data.playerLevel += 1;
      leveledUp = true;

      // Check milestones
      for (const m of UNLOCK_MILESTONES) {
        if (m.level === this.data.playerLevel) {
          if (m.vehicleIds) {
            for (const v of m.vehicleIds) {
              if (!this.data.unlockedVehicles.includes(v)) {
                this.data.unlockedVehicles.push(v);
                newUnlockedVehicles.push(v);
              }
            }
          }
          if (m.trackIds) {
            for (const t of m.trackIds) {
              if (!this.data.unlockedTracks.includes(t)) {
                this.data.unlockedTracks.push(t);
                newUnlockedTracks.push(t);
              }
            }
          }
        }
      }
    }

    // 3. Evaluate Personal Bests
    let isNewPersonalBestLap = false;
    let isNewPersonalBestRace = false;

    const existingPB = this.data.personalBests[canonicalId];
    if (!existingPB) {
      if (bestLapTime > 0 && totalTime > 0) {
        isNewPersonalBestLap = true;
        isNewPersonalBestRace = true;
        this.data.personalBests[canonicalId] = {
          bestLap: bestLapTime,
          bestTotalTime: totalTime,
          date: new Date().toISOString().split('T')[0]
        };
      }
    } else {
      if (bestLapTime > 0 && (existingPB.bestLap <= 0 || bestLapTime < existingPB.bestLap)) {
        isNewPersonalBestLap = true;
        existingPB.bestLap = bestLapTime;
      }
      if (totalTime > 0 && (existingPB.bestTotalTime <= 0 || totalTime < existingPB.bestTotalTime)) {
        isNewPersonalBestRace = true;
        existingPB.bestTotalTime = totalTime;
      }
      if (isNewPersonalBestLap || isNewPersonalBestRace) {
        existingPB.date = new Date().toISOString().split('T')[0];
      }
    }

    // 4. Update Career Stats
    const stats: CareerStats = this.data.stats;
    stats.racesCompleted += 1;
    if (finishingPosition === 1) stats.wins += 1;
    if (finishingPosition <= 3) stats.podiums += 1;
    stats.totalRaceTime += totalTime;
    stats.totalDistanceMeters += trackDistanceMeters;
    if (cleanRaceBonus) stats.cleanRaces += 1;

    // Track usage
    stats.vehicleUsage[vehicleId] = (stats.vehicleUsage[vehicleId] || 0) + 1;
    stats.trackUsage[canonicalId] = (stats.trackUsage[canonicalId] || 0) + 1;

    // Recalculate favorites
    let maxVCount = 0;
    for (const [vid, cnt] of Object.entries(stats.vehicleUsage)) {
      if (cnt > maxVCount) {
        maxVCount = cnt;
        stats.favoriteVehicleId = vid;
      }
    }
    let maxTCount = 0;
    for (const [tid, cnt] of Object.entries(stats.trackUsage)) {
      if (cnt > maxTCount) {
        maxTCount = cnt;
        stats.favoriteTrackId = tid;
      }
    }

    if (finishingPosition === 1) {
      stats.highestDifficultyWon = difficulty;
    }

    // 5. Persist & Notify
    this.saveData();
    this.notify();

    return {
      xpEarned: earnedXP,
      creditsEarned: earnedCredits,
      leveledUp,
      oldLevel,
      newLevel: this.data.playerLevel,
      newUnlockedVehicles,
      newUnlockedTracks,
      completedCircuit,
      isNewPersonalBestLap,
      isNewPersonalBestRace,
      cleanRaceBonus
    };
  }
}
