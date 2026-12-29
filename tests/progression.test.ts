import { describe, expect, it } from 'vitest';
import {
  ProgressionManager,
  XP_PER_LEVEL,
  CIRCUIT_COMPLETION_XP,
  CIRCUIT_COMPLETION_CREDITS
} from '../src/progression/ProgressionManager';
import { AIDifficultyLevel } from '../src/game/race/RaceConfig';

const progression = ProgressionManager.getInstance();

describe('ProgressionManager', () => {
  it('starts with sensible defaults, valid unlock IDs and the career ramp at stage one', () => {
    const data = progression.getData();
    expect(data.playerLevel).toBe(1);
    expect(data.settings.reducedMotionExplicit).toBe(false);
    expect(progression.isVehicleUnlocked('sports_porsche_930')).toBe(true);
    expect(progression.isVehicleUnlocked('suv_ford_f150_raptor')).toBe(true);
    expect(progression.isVehicleUnlocked('sports_toyota_supra_rz')).toBe(false);
    expect(progression.isVehicleUnlocked('formula_mclaren_mcl35m')).toBe(false);
    expect(progression.isTrackUnlocked('alpine-circuit')).toBe(true);
    expect(progression.isTrackUnlocked('gp-technical')).toBe(false);
    expect(progression.getCareerDifficulty('alpine-circuit')).toBe(AIDifficultyLevel.EASY);
    expect(progression.getCareerDifficulty('desert-canyon')).toBe(AIDifficultyLevel.NORMAL);
    expect(progression.getCareerDifficulty('gp-technical')).toBe(AIDifficultyLevel.EXPERT);
    expect(progression.getCompletedCircuitCount()).toBe(0);
  });

  it('marks reduced motion as explicitly chosen only when that setting is updated', () => {
    progression.updateAccessibilitySettings({ masterVolume: 0.6 });
    expect(progression.getData().settings.reducedMotionExplicit).toBe(false);

    progression.updateAccessibilitySettings({ reducedMotion: true });
    expect(progression.getData().settings.reducedMotion).toBe(true);
    expect(progression.getData().settings.reducedMotionExplicit).toBe(true);
  });

  it('awards a clean win with podium XP, circuit completion bonus, level up, unlocks and a personal best', () => {
    const reward = progression.evaluateRaceRewards({
      finishingPosition: 1,
      totalLaps: 3,
      totalTime: 180,
      bestLapTime: 58.5,
      trackId: 'alpine-circuit',
      vehicleId: 'sports_porsche_930',
      difficulty: AIDifficultyLevel.EASY,
      wallCollisions: 0,
      trackDistanceMeters: 4200
    });

    // (150 base + 350 win + 100 clean) * 0.8 Easy + 600 first circuit completion
    const baseXP = Math.round(600 * 0.8) + CIRCUIT_COMPLETION_XP;
    const baseCredits = Math.round(1150 * 0.8) + CIRCUIT_COMPLETION_CREDITS;
    expect(reward.xpEarned).toBe(baseXP);
    expect(reward.creditsEarned).toBe(baseCredits);
    expect(reward.cleanRaceBonus).toBe(true);
    expect(reward.completedCircuit).toBe(true);
    expect(reward.leveledUp).toBe(true);
    expect(reward.oldLevel).toBe(1);
    expect(reward.newLevel).toBe(2);
    expect(progression.getData().xp).toBe(baseXP - XP_PER_LEVEL);
    expect(reward.newUnlockedVehicles).toContain('sports_toyota_supra_rz');
    expect(reward.newUnlockedVehicles).toContain('rally_mitsubishi_evo6');
    expect(reward.newUnlockedTracks).toContain('desert-canyon');
    expect(reward.isNewPersonalBestLap).toBe(true);
    expect(reward.isNewPersonalBestRace).toBe(true);
    expect(progression.isCircuitCompleted('alpine-circuit')).toBe(true);

    const pb = progression.getPersonalBest('alpine-circuit');
    expect(pb?.bestLap).toBe(58.5);
    expect(pb?.bestTotalTime).toBe(180);

    const stats = progression.getData().stats;
    expect(stats.racesCompleted).toBe(1);
    expect(stats.wins).toBe(1);
    expect(stats.cleanRaces).toBe(1);
    expect(stats.highestDifficultyWon).toBe(AIDifficultyLevel.EASY);
  });

  it('applies difficulty multipliers on a replay and does not overwrite better records', () => {
    const reward = progression.evaluateRaceRewards({
      finishingPosition: 4,
      totalLaps: 3,
      totalTime: 210,
      bestLapTime: 65,
      trackId: 'alpine-circuit',
      vehicleId: 'rally_subaru_22b',
      difficulty: AIDifficultyLevel.EASY,
      wallCollisions: 3,
      trackDistanceMeters: 4200
    });

    // 150 base XP / 300 credits at 0.8x difficulty, no podium, no clean bonus, circuit already completed
    expect(reward.xpEarned).toBe(120);
    expect(reward.creditsEarned).toBe(240);
    expect(reward.completedCircuit).toBe(false);
    expect(reward.cleanRaceBonus).toBe(false);
    expect(reward.leveledUp).toBe(false);
    expect(reward.isNewPersonalBestLap).toBe(false);
    expect(reward.isNewPersonalBestRace).toBe(false);
    expect(progression.getPersonalBest('alpine-circuit')?.bestLap).toBe(58.5);

    const stats = progression.getData().stats;
    expect(stats.racesCompleted).toBe(2);
    expect(stats.wins).toBe(1);
    expect(stats.cleanRaces).toBe(1);
    expect(stats.favoriteVehicleId).toBe('sports_porsche_930');
  });

  it('completing each circuit in order raises the AI tier and unlocks the next circuit', () => {
    // Alpine is done; the field there already steps up to Normal, Desert starts on Normal.
    expect(progression.isTrackUnlocked('desert-canyon')).toBe(true);
    expect(progression.getCareerDifficulty('alpine-circuit')).toBe(AIDifficultyLevel.NORMAL);
    expect(progression.getCareerDifficulty('desert-canyon')).toBe(AIDifficultyLevel.NORMAL);

    const desert = progression.evaluateRaceRewards({
      finishingPosition: 3,
      totalLaps: 3,
      totalTime: 150,
      bestLapTime: 48,
      trackId: 'desert-canyon',
      vehicleId: 'sports_toyota_supra_rz',
      difficulty: progression.getCareerDifficulty('desert-canyon'),
      wallCollisions: 2,
      trackDistanceMeters: 5100
    });
    expect(desert.completedCircuit).toBe(true);
    expect(desert.leveledUp).toBe(true);
    expect(desert.newLevel).toBe(3);
    expect(desert.newUnlockedTracks).toContain('coastal-speedway');
    expect(desert.newUnlockedVehicles).toContain('supercar_mclaren_765lt');
    expect(progression.getCareerDifficulty('alpine-circuit')).toBe(AIDifficultyLevel.HARD);
    expect(progression.getCareerDifficulty('coastal-speedway')).toBe(AIDifficultyLevel.HARD);

    const coastal = progression.evaluateRaceRewards({
      finishingPosition: 4,
      totalLaps: 3,
      totalTime: 140,
      bestLapTime: 44,
      trackId: 'coastal-speedway',
      vehicleId: 'supercar_mclaren_765lt',
      difficulty: progression.getCareerDifficulty('coastal-speedway'),
      wallCollisions: 2,
      trackDistanceMeters: 4800
    });
    expect(coastal.completedCircuit).toBe(true);
    // 150 * 1.3 Hard + 600 completion = 795 -> at least one level from a fresh circuit
    expect(coastal.xpEarned).toBe(Math.round(150 * 1.3) + CIRCUIT_COMPLETION_XP);
    expect(coastal.leveledUp).toBe(true);
    expect(coastal.newLevel).toBeGreaterThanOrEqual(4);
    expect(coastal.newUnlockedTracks).toContain('gp-technical');
    expect(progression.isVehicleUnlocked('supercar_ferrari_296')).toBe(true);
    expect(progression.getCareerDifficulty('gp-technical')).toBe(AIDifficultyLevel.EXPERT);

    const gp = progression.evaluateRaceRewards({
      finishingPosition: 4,
      totalLaps: 3,
      totalTime: 130,
      bestLapTime: 40,
      trackId: 'gp-technical',
      vehicleId: 'supercar_ferrari_296',
      difficulty: progression.getCareerDifficulty('gp-technical'),
      wallCollisions: 2,
      trackDistanceMeters: 4200
    });
    expect(gp.completedCircuit).toBe(true);
    expect(gp.leveledUp).toBe(true);
    // Finishing the full ladder unlocks the top-tier Formula class
    expect(progression.isVehicleUnlocked('formula_mclaren_mcl35m')).toBe(true);
    expect(progression.isTrackUnlocked('gp-technical')).toBe(true);

    // All four circuits complete: every circuit now runs on the top tier
    expect(progression.getCompletedCircuitCount()).toBe(4);
    for (const trackId of ['alpine-circuit', 'desert-canyon', 'coastal-speedway', 'gp-technical']) {
      expect(progression.getCareerDifficulty(trackId)).toBe(AIDifficultyLevel.EXPERT);
    }
  });
});
