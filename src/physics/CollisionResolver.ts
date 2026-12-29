import { VehiclePhysics } from './VehiclePhysics';

const RESTITUTION = 0.18;        // Low bounce: wheel-to-wheel contact is mostly inelastic
const TANGENT_FRICTION = 0.22;   // Coulomb friction cap along the contact tangent
const POSITION_CORRECTION = 0.6; // Percent of overlap resolved per step (prevents popping)
const MAX_CONTACTS = 4;

interface Contact {
  nx: number;
  nz: number;
  penetration: number;
  contactX: number;
  contactZ: number;
}

/**
 * Resolves a vehicle-to-vehicle collision using two oriented collision circles per car
 * (front and rear axle centres, radius = half car width). This captures rear-end hits,
 * side-swipes, and off-centre T-bones far better than a single bounding circle.
 *
 * All active contacts share the normal impulse equally, so symmetric contacts cancel
 * their yaw torque (a flat side-swipe does not spin the cars), while off-centre hits
 * produce realistic spin. Momentum is conserved (mass-weighted).
 *
 * @returns Impact severity in m/s (largest normal closing speed), 0 if no contact
 */
export function resolveVehiclePair(a: VehiclePhysics, b: VehiclePhysics): number {
  const dimsA = a.config.dimensions;
  const dimsB = b.config.dimensions;
  const radiusA = Math.max(0.75, dimsA.width * 0.5);
  const radiusB = Math.max(0.75, dimsB.width * 0.5);
  const contactRadius = radiusA + radiusB;
  const contactRadiusSq = contactRadius * contactRadius;
  const offsetA = Math.max(0.25, dimsA.length * 0.5 - radiusA);
  const offsetB = Math.max(0.25, dimsB.length * 0.5 - radiusB);

  const massA = Math.max(1, a.config.mass);
  const massB = Math.max(1, b.config.mass);
  const invMassA = 1 / massA;
  const invMassB = 1 / massB;
  const invMassSum = invMassA + invMassB;
  const inertiaA = (massA * (dimsA.length * dimsA.length + dimsA.width * dimsA.width)) / 12;
  const inertiaB = (massB * (dimsB.length * dimsB.length + dimsB.width * dimsB.width)) / 12;

  const sinA = Math.sin(a.heading);
  const cosA = Math.cos(a.heading);
  const sinB = Math.sin(b.heading);
  const cosB = Math.cos(b.heading);

  // Collision circle centers (front = +offset along forward, rear = -offset)
  const circleAx = [a.position.x + sinA * offsetA, a.position.x - sinA * offsetA];
  const circleAz = [a.position.z + cosA * offsetA, a.position.z - cosA * offsetA];
  const circleBx = [b.position.x + sinB * offsetB, b.position.x - sinB * offsetB];
  const circleBz = [b.position.z + cosB * offsetB, b.position.z - cosB * offsetB];

  // 1. Gather all overlapping circle pairs
  const contacts: Contact[] = [];
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      const ax = circleAx[i];
      const az = circleAz[i];
      const bx = circleBx[j];
      const bz = circleBz[j];
      const dx = bx - ax;
      const dz = bz - az;
      const distSq = dx * dx + dz * dz;
      if (distSq >= contactRadiusSq || distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      contacts.push({
        nx: dx / dist,
        nz: dz / dist,
        penetration: contactRadius - dist,
        contactX: (ax + bx) * 0.5,
        contactZ: (az + bz) * 0.5
      });
      if (contacts.length >= MAX_CONTACTS) break;
    }
    if (contacts.length >= MAX_CONTACTS) break;
  }
  if (contacts.length === 0) return 0;

  // 2. Positional separation split by inverse mass
  let posAx = 0;
  let posAz = 0;
  let posBx = 0;
  let posBz = 0;
  for (const c of contacts) {
    const corr = c.penetration * POSITION_CORRECTION;
    posAx -= c.nx * corr * (invMassA / invMassSum);
    posAz -= c.nz * corr * (invMassA / invMassSum);
    posBx += c.nx * corr * (invMassB / invMassSum);
    posBz += c.nz * corr * (invMassB / invMassSum);
  }

  // 3. Velocity response from the pre-contact velocities
  const vAx = a.forwardSpeed * sinA + a.lateralSpeed * cosA;
  const vAz = a.forwardSpeed * cosA - a.lateralSpeed * sinA;
  const vBx = b.forwardSpeed * sinB + b.lateralSpeed * cosB;
  const vBz = b.forwardSpeed * cosB - b.lateralSpeed * sinB;
  const rvx = vBx - vAx;
  const rvz = vBz - vAz;

  // Only contacts that are actually closing get an impulse; share the load equally
  const closingIndices: number[] = [];
  let severity = 0;
  for (let k = 0; k < contacts.length; k++) {
    const vn = rvx * contacts[k].nx + rvz * contacts[k].nz;
    if (vn < 0) {
      closingIndices.push(k);
      severity = Math.max(severity, -vn);
    }
  }
  if (closingIndices.length === 0) {
    // Resting/interpenetrating contact: only separate positions
    a.position.x += posAx;
    a.position.z += posAz;
    b.position.x += posBx;
    b.position.z += posBz;
    return 0;
  }

  const share = 1 / closingIndices.length;
  let dvAx = 0;
  let dvAz = 0;
  let dvBx = 0;
  let dvBz = 0;
  let dYawA = 0;
  let dYawB = 0;

  for (const k of closingIndices) {
    const c = contacts[k];
    const vn = rvx * c.nx + rvz * c.nz;
    const jn = (-(1 + RESTITUTION) * vn * share) / invMassSum;

    // Coulomb-clamped tangential friction impulse
    const tx = -c.nz;
    const tz = c.nx;
    const vt = rvx * tx + rvz * tz;
    let jt = -vt / invMassSum;
    const maxFriction = TANGENT_FRICTION * jn * closingIndices.length; // cap per unit share
    jt = Math.max(-maxFriction, Math.min(maxFriction, jt)) * share;

    const totalFx = c.nx * jn + tx * jt;
    const totalFz = c.nz * jn + tz * jt;

    // Equal and opposite impulses on A and B
    dvAx -= totalFx * invMassA;
    dvAz -= totalFz * invMassA;
    dvBx += totalFx * invMassB;
    dvBz += totalFz * invMassB;

    // Yaw torque about the vertical axis: tau_y = r.z * F.x - r.x * F.z
    const rax = c.contactX - a.position.x;
    const raz = c.contactZ - a.position.z;
    const rbx = c.contactX - b.position.x;
    const rbz = c.contactZ - b.position.z;
    dYawA += (raz * -totalFx - rax * -totalFz) / inertiaA;
    dYawB += (rbz * totalFx - rbx * totalFz) / inertiaB;
  }

  // 4. Apply accumulated results
  if (dvAx !== 0 || dvAz !== 0) a.applyWorldVelocityDelta(dvAx, dvAz);
  if (dvBx !== 0 || dvBz !== 0) b.applyWorldVelocityDelta(dvBx, dvBz);
  if (dYawA !== 0) a.addYawRate(dYawA);
  if (dYawB !== 0) b.addYawRate(dYawB);
  a.position.x += posAx;
  a.position.z += posAz;
  b.position.x += posBx;
  b.position.z += posBz;

  return severity;
}
