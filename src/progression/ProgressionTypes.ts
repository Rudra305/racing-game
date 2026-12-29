export interface PersonalBestRecord {
  bestLap: number;
  bestTotalTime: number;
  date: string;
}

export interface CareerStats {
  racesCompleted: number;
  wins: number;
  podiums: number;
  totalRaceTime: number; // in seconds
  totalDistanceMeters: number;
  favoriteVehicleId: string;
  favoriteTrackId: string;
  highestDifficultyWon: string;
  cleanRaces: number;
  vehicleUsage: Record<string, number>;
  trackUsage: Record<string, number>;
}

export interface UserAccessibilitySettings {
  reducedMotion: boolean;
  /** False until the player explicitly toggles the setting; when false the OS preference wins. */
  reducedMotionExplicit?: boolean;
  masterVolume: number;
  engineVolume: number;
}

export interface ProgressionData {
  version: 1;
  playerLevel: number;
  xp: number;
  credits: number;
  unlockedVehicles: string[];
  unlockedTracks: string[];
  /** Career circuits the player has finished; drives the AI difficulty ramp. */
  completedTracks: string[];
  personalBests: Record<string, PersonalBestRecord>; // trackId -> PB
  stats: CareerStats;
  settings: UserAccessibilitySettings;
  debugUnlockAll: boolean;
}

export interface RaceRewardResult {
  xpEarned: number;
  creditsEarned: number;
  leveledUp: boolean;
  oldLevel: number;
  newLevel: number;
  newUnlockedVehicles: string[];
  newUnlockedTracks: string[];
  /** True the first time the player finishes a given circuit. */
  completedCircuit: boolean;
  isNewPersonalBestLap: boolean;
  isNewPersonalBestRace: boolean;
  cleanRaceBonus: boolean;
}

export interface UnlockMilestone {
  level: number;
  vehicleIds?: string[];
  trackIds?: string[];
  description: string;
}

export const UNLOCK_MILESTONES: UnlockMilestone[] = [
  {
    level: 1,
    vehicleIds: ['sports_porsche_930', 'rally_subaru_22b', 'suv_ford_f150_raptor'],
    trackIds: ['alpine-circuit'],
    description: 'Starter Roster: Classic 930 Turbo, 22B STi Rally, Raptor SUV & Alpine Test Circuit'
  },
  {
    level: 2,
    vehicleIds: ['sports_toyota_supra_rz', 'rally_mitsubishi_evo6'],
    trackIds: ['desert-canyon'],
    description: 'Level 2: Toyota Supra RZ, Mitsubishi Evo VI & Canyon Diablo Speedway'
  },
  {
    level: 3,
    vehicleIds: ['supercar_mclaren_765lt', 'sports_toyota_gr_supra'],
    trackIds: ['coastal-speedway'],
    description: 'Level 3: 2020 McLaren 765LT, GR Supra & Pacific Coastal Speedway'
  },
  {
    level: 4,
    vehicleIds: ['supercar_ferrari_296', 'rally_mitsubishi_evo_tme'],
    trackIds: ['gp-technical'],
    description: 'Level 4: Ferrari 296 GTB, Evo TME & Grand Prix Technical Circuit'
  },
  {
    level: 5,
    vehicleIds: ['formula_mclaren_mcl35m', 'formula_red_bull_f1'],
    description: 'Level 5 (Master): Formula single-seaters'
  }
];
