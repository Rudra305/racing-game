import { AIDifficultyLevel } from '../game/race/RaceConfig';

export interface CareerCircuit {
  trackId: string;
  /** Base AI difficulty of this stage. */
  difficulty: AIDifficultyLevel;
  /** AI grid cars for this stage, cycled to fill the field. */
  aiVehicles: string[];
  /** Player car with the best pace unlocked by this stage; the field is balanced around it. */
  referenceVehicleId: string;
}

/**
 * Career order of the four circuits. Each stage raises the AI tier by one step and
 * fields cars from the tier the player unlocks for that stage, so every race stays
 * competitive without pitting starter cars against supercars.
 */
export const CAREER_LADDER: CareerCircuit[] = [
  {
    trackId: 'alpine-circuit',
    difficulty: AIDifficultyLevel.EASY,
    referenceVehicleId: 'rally_subaru_22b',
    aiVehicles: [
      'sports_porsche_930',
      'rally_subaru_22b',
      'suv_ford_f150_raptor',
      'sports_porsche_930',
      'rally_subaru_22b'
    ]
  },
  {
    trackId: 'desert-canyon',
    difficulty: AIDifficultyLevel.NORMAL,
    referenceVehicleId: 'sports_toyota_supra_rz',
    aiVehicles: [
      'sports_toyota_supra_rz',
      'rally_mitsubishi_evo6',
      'rally_subaru_22b',
      'sports_porsche_930',
      'rally_mitsubishi_evo_tme'
    ]
  },
  {
    trackId: 'coastal-speedway',
    difficulty: AIDifficultyLevel.HARD,
    referenceVehicleId: 'supercar_mclaren_765lt',
    aiVehicles: [
      'supercar_mclaren_765lt',
      'supercar_ferrari_296',
      'sports_toyota_gr_supra',
      'sports_toyota_supra_rz',
      'rally_mitsubishi_evo_tme'
    ]
  },
  {
    trackId: 'gp-technical',
    difficulty: AIDifficultyLevel.EXPERT,
    referenceVehicleId: 'supercar_ferrari_296',
    aiVehicles: [
      'supercar_mclaren_765lt',
      'supercar_ferrari_296',
      'sports_toyota_gr_supra',
      'sports_toyota_supra_rz',
      'rally_mitsubishi_evo_tme'
    ]
  }
];

const DIFFICULTY_TIERS: AIDifficultyLevel[] = [
  AIDifficultyLevel.EASY,
  AIDifficultyLevel.NORMAL,
  AIDifficultyLevel.HARD,
  AIDifficultyLevel.EXPERT
];

export function canonicalTrackId(trackId: string): string {
  if (trackId === 'canyon-diablo') return 'desert-canyon';
  if (trackId === 'grand-prix') return 'gp-technical';
  return trackId;
}

export function getCareerCircuit(trackId: string): CareerCircuit | undefined {
  const id = canonicalTrackId(trackId);
  return CAREER_LADDER.find((circuit) => circuit.trackId === id);
}

export function getCareerIndex(trackId: string): number {
  const id = canonicalTrackId(trackId);
  const index = CAREER_LADDER.findIndex((circuit) => circuit.trackId === id);
  return index < 0 ? 0 : index;
}

/** Number of distinct career circuits the player has finished. */
export function countCompletedCircuits(completedTracks: readonly string[]): number {
  const completed = new Set(completedTracks.map(canonicalTrackId));
  return CAREER_LADDER.reduce((count, circuit) => count + (completed.has(circuit.trackId) ? 1 : 0), 0);
}

/**
 * AI difficulty for a circuit: the stage's base tier, raised by every circuit the player
 * has completed. Alpine starts on Easy and each completed circuit steps the field up one
 * tier, so by the time all four circuits are done every circuit runs on Expert.
 */
export function getCareerDifficulty(
  trackId: string,
  completedTracks: readonly string[]
): AIDifficultyLevel {
  const tier = Math.max(getCareerIndex(trackId), countCompletedCircuits(completedTracks));
  return DIFFICULTY_TIERS[Math.min(DIFFICULTY_TIERS.length - 1, tier)];
}
