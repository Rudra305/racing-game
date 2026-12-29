import { describe, expect, it } from 'vitest';
import { ProgressionManager } from '../src/progression/ProgressionManager';
import { AIDifficultyLevel } from '../src/game/race/RaceConfig';

const progression = ProgressionManager.getInstance();

describe('ProgressionManager', () => {
  it('starts with sensible defaults and reduced motion not yet explicitly chosen', () => {
    const data = progression.getData();
    expect(data.playerLevel).toBe(1);
    expect(data.settings.reducedMotionExplicit).toBe(false);
    expect(progression.isVehicleUnlocked('sports_porsche_930')).toBe(true);
    expect(progression.isVehicleUnlocked('formula_clean')).toBe(false);
    expect(progression.isTrackUnlocked('alpine-circuit')).toBe(true);
    expect(progression.isTrackUnlocked('gp-technical')).toBe(false);
  });

  it('marks reduced motion as explicitly chosen only when that setting is updated', () => {
    progression.updateAccessibilitySettings({ masterVolume: 0.6 });
    expect(progression.getData().settings.reducedMotionExplicit).toBe(false);

    progression.updateAccessibilitySettings({ reducedMotion: true });
    expect(progression.getData().settings.reducedMotion).toBe(true);
    expect(progression.getData().settings.reducedMotionExplicit).toBe(true);
  });

  it('awards a clean win with podium XP, levels up, unlocks content and records a personal best', () => {
    const reward = progression.evaluateRaceRewards({
      finishingPosition: 1,
      totalLaps: 3,
      totalTime: 180,
      bestLapTime: 58.5,
      trackId: 'alpine-circuit',
      vehicleId: 'sports_porsche_930',
      difficulty: AIDifficultyLevel.NORMAL,
      wallCollisions: 0,
      trackDistanceMeters: 4200
    });

    // 150 base + 350 win + 100 clean = 600 XP at 1.0x difficulty
    expect(reward.xpEarned).toBe(600);
    expect(reward.creditsEarned).toBe(1150);
    expect(reward.cleanRaceBonus).toBe(true);
    expect(reward.leveledUp).toBe(true);
    expect(reward.oldLevel).toBe(1);
    expect(reward.newLevel).toBe(2);
    expect(progression.getData().xp).toBe(100);
    expect(reward.newUnlockedVehicles).toContain('sports_toyota_supra');
    expect(reward.newUnlockedTracks).toContain('desert-canyon');
    expect(reward.isNewPersonalBestLap).toBe(true);
    expect(reward.isNewPersonalBestRace).toBe(true);

    const pb = progression.getPersonalBest('alpine-circuit');
    expect(pb?.bestLap).toBe(58.5);
    expect(pb?.bestTotalTime).toBe(180);

    const stats = progression.getData().stats;
    expect(stats.racesCompleted).toBe(1);
    expect(stats.wins).toBe(1);
    expect(stats.cleanRaces).toBe(1);
    expect(stats.highestDifficultyWon).toBe(AIDifficultyLevel.NORMAL);
  });

  it('applies difficulty multipliers and does not overwrite better records', () => {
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

    // 150 base XP / 300 credits at 0.8x difficulty, no podium and no clean bonus
    expect(reward.xpEarned).toBe(120);
    expect(reward.creditsEarned).toBe(240);
    expect(reward.cleanRaceBonus).toBe(false);
    expect(reward.isNewPersonalBestLap).toBe(false);
    expect(reward.isNewPersonalBestRace).toBe(false);
    expect(progression.getPersonalBest('alpine-circuit')?.bestLap).toBe(58.5);

    const stats = progression.getData().stats;
    expect(stats.racesCompleted).toBe(2);
    expect(stats.wins).toBe(1);
    expect(stats.cleanRaces).toBe(1);
    expect(stats.favoriteVehicleId).toBe('sports_porsche_930');
  });
});
