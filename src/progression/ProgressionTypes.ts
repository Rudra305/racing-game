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
    vehicleIds: ['sports_porsche_930', 'rally_subaru_22b', 'suv_ford_raptor'],
    trackIds: ['alpine-circuit'],
    description: 'Starter Roster: Classic 930 Turbo, 22B STi Rally, Raptor SUV & Alpine Test Circuit'
  },
  {
    level: 2,
    vehicleIds: ['sports_toyota_supra'],
    trackIds: ['desert-canyon'],
    description: 'Level 2: 1994 Toyota Supra Turbo & Canyon Diablo Speedway'
  },
  {
    level: 3,
    vehicleIds: ['supercar_mclaren_765lt'],
    trackIds: ['coastal-speedway'],
    description: 'Level 3: 2020 McLaren 765LT & Pacific Coastal Speedway'
  },
  {
    level: 4,
    vehicleIds: ['supercar_mclaren_f1'],
    trackIds: ['gp-technical'],
    description: 'Level 4: 1995 McLaren F1 & Grand Prix Technical Circuit'
  },
  {
    level: 5,
    vehicleIds: ['formula_clean'],
    description: 'Level 5 (Master): Apex Formula Single-Seater'
  }
];
