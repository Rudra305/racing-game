export enum AIDifficultyLevel {
  EASY = 'EASY',
  NORMAL = 'NORMAL',
  HARD = 'HARD',
  EXPERT = 'EXPERT'
}

/** 'AUTO' follows the career ramp (rises with each completed circuit); any other value is a manual override. */
export type AIDifficultyPreference = 'AUTO' | AIDifficultyLevel;

export interface RubberBandingConfig {
  enabled: boolean;
  strength: number; // 0.0 to 1.0 (default 0)
}

/** RACE: 3 laps against the AI field. TIME_ATTACK: solo lap chase with a ghost of your best lap. */
export type RaceMode = 'RACE' | 'TIME_ATTACK';

export interface RaceConfig {
  mode: RaceMode;
  laps: number;
  aiCount: number;
  countdownDuration: number;
  difficulty: AIDifficultyLevel;
  timeLimit?: number;
  allowRestart: boolean;
  rubberBanding: RubberBandingConfig;
}

export const DEFAULT_RACE_CONFIG: RaceConfig = {
  mode: 'RACE',
  laps: 3,
  aiCount: 5, // 5 AI + 1 Player = 6 cars on grid
  countdownDuration: 3.0,
  difficulty: AIDifficultyLevel.NORMAL,
  allowRestart: true,
  rubberBanding: {
    enabled: false,
    strength: 0
  }
};
