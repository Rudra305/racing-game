export type ReplayCameraMode = 'CHASE' | 'HOOD' | 'TV';

export interface ReplayVehicleTransform {
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface ReplayPlayerFrame extends ReplayVehicleTransform {
  speedKmH: number;
  steer: number;
  wheelRot: number;
}

export interface ReplayAIFrame extends ReplayVehicleTransform {
  id: number;
}

export interface ReplayFrame {
  time: number;
  player: ReplayPlayerFrame;
  ai: ReplayAIFrame[];
}

export interface ReplayData {
  trackId: string;
  vehicleId: string;
  duration: number;
  frames: ReplayFrame[];
}
