import { VehicleConfig } from '../../vehicles/VehicleConfig';

export interface SpeedEnvelopeOptions {
  /** Fraction of available tire grip the driver dares to use in corners. */
  gripUsage?: number;
  /** Fraction of available braking traction used on corner entry. */
  brakeUsage?: number;
  /** Hard speed cap in m/s. */
  maxSpeed?: number;
  /** Minimum speed in m/s for the tightest corners. */
  minSpeed?: number;
  /** Multiplier on available grip (e.g. wet road). */
  surfaceGrip?: number;
}

const AIR_DENSITY = 1.225;
const GRAVITY = 9.81;
// Cornering grip the AI plans with. Tires peak higher (PEAK_LATERAL_MU = 1.4) but the
// envelope leaves headroom for line corrections, trail braking and load sensitivity.
const TIRE_MU = 1.18;

function steerCurvatureAt(speedMs: number, maxSteerAngle: number, wheelBase: number): number {
  const kmh = speedMs * 3.6;
  const speedAboveBase = Math.max(0, (kmh - 30.0) / 120.0);
  const taper = Math.max(0.28, 1.0 / (1.0 + speedAboveBase * 1.35));
  // 0.9 accounts for steering rack filter lag and controller tracking error.
  const angle = maxSteerAngle * taper * 0.9;
  return Math.sin(angle) / wheelBase;
}

/**
 * Computes the maximum speed at each sample of a closed loop from the car's real
 * physics parameters: tire grip ceiling (including downforce), steering geometry,
 * and a backward braking pass so every corner entry is achievable.
 */
export function computeSpeedEnvelope(
  curvatures: ArrayLike<number>,
  config: VehicleConfig,
  totalLength: number,
  options: SpeedEnvelopeOptions = {}
): Float32Array {
  const count = curvatures.length;
  const speeds = new Float32Array(count);
  if (count === 0) return speeds;

  const ds = totalLength / count;
  // Peak lateral force arrives at a real slip angle and the tires lose some grip to load
  // sensitivity and combined slip, so the AI plans corners at 85% of the friction ceiling.
  const gripUsage = options.gripUsage ?? 0.85;
  const surfaceGrip = options.surfaceGrip ?? 1.0;
  const maxSpeed = options.maxSpeed ?? 92;
  const minSpeed = options.minSpeed ?? 7;

  const muLat = TIRE_MU * gripUsage * surfaceGrip;
  const downforceAccelPerV2 =
    (0.5 * AIR_DENSITY * config.aerodynamics.downforceCoefficient * config.aerodynamics.frontalArea) / config.mass;
  const brakeMu = (config.handling.baseGrip / 26.0) * 1.15 * (options.brakeUsage ?? 0.85) * surfaceGrip;
  const brakeDecel = Math.max(3.0, brakeMu * GRAVITY);
  const wheelBase = config.dimensions.wheelBase;
  const maxSteer = config.handling.maxSteerAngle;

  for (let i = 0; i < count; i++) {
    const k = Math.max(0.0004, curvatures[i]);

    // 1. Tire grip ceiling: v^2 * k = muLat * (g + kDown * v^2)
    const denom = k - muLat * downforceAccelPerV2;
    const vGrip = denom > 0.0001 ? Math.sqrt((muLat * GRAVITY) / denom) : maxSpeed;

    // 2. Steering geometry ceiling at speed (solve by bisection on monotonic taper)
    let vSteer = maxSpeed;
    if (steerCurvatureAt(maxSpeed, maxSteer, wheelBase) < k) {
      let lo = minSpeed;
      let hi = maxSpeed;
      for (let it = 0; it < 18; it++) {
        const mid = (lo + hi) * 0.5;
        if (steerCurvatureAt(mid, maxSteer, wheelBase) >= k) lo = mid;
        else hi = mid;
      }
      vSteer = lo;
    }

    speeds[i] = Math.max(minSpeed, Math.min(maxSpeed, Math.min(vGrip, vSteer)));
  }

  // Backward pass: a car must be able to brake down to the next point's speed.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = count - 1; i >= 0; i--) {
      const nextSpeed = speeds[(i + 1) % count];
      const brakingLimit = Math.sqrt(nextSpeed * nextSpeed + 2.0 * brakeDecel * ds);
      if (brakingLimit < speeds[i]) speeds[i] = brakingLimit;
    }
  }

  return speeds;
}

/**
 * Linearly interpolates a speed envelope at an arbitrary track distance.
 */
export function sampleSpeedEnvelope(
  envelope: Float32Array,
  distance: number,
  totalLength: number
): number {
  const count = envelope.length;
  if (count === 0) return 0;
  const wrapped = ((distance % totalLength) + totalLength) % totalLength;
  const exact = (wrapped / totalLength) * count;
  const i0 = Math.floor(exact) % count;
  const i1 = (i0 + 1) % count;
  const f = exact - Math.floor(exact);
  return envelope[i0] + (envelope[i1] - envelope[i0]) * f;
}
