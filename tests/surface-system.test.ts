import { describe, expect, it } from 'vitest';
import { SurfaceSystem } from '../src/physics/SurfaceSystem';
import { SurfaceType } from '../src/terrain/TerrainSurface';

const HALF_ROAD = 6;

function settle(surface: SurfaceSystem, lateralDistance: number, halfRoadWidth: number, steps = 200) {
  let result = surface.update(lateralDistance, halfRoadWidth);
  for (let i = 1; i < steps; i++) {
    result = surface.update(lateralDistance, halfRoadWidth);
  }
  return result;
}

describe('SurfaceSystem', () => {
  it('starts on asphalt with neutral grip', () => {
    const surface = new SurfaceSystem();
    expect(surface.currentSurface).toBe(SurfaceType.ASPHALT);
    expect(surface.effectiveGrip).toBe(1.0);
    expect(surface.isOnKerb).toBe(false);
  });

  it('classifies surface by lateral distance from the road centre', () => {
    const surface = new SurfaceSystem();
    const onRoad = settle(surface, 0, HALF_ROAD);
    expect(onRoad.type).toBe(SurfaceType.ASPHALT);
    expect(surface.isOnKerb).toBe(false);

    const onKerb = settle(surface, HALF_ROAD + 0.4, HALF_ROAD);
    expect(onKerb.type).toBe(SurfaceType.KERB);
    expect(surface.isOnKerb).toBe(true);

    const onGrass = settle(surface, HALF_ROAD + 12, HALF_ROAD);
    expect(onGrass.type).toBe(SurfaceType.GRASS);
    expect(onGrass.grip).toBeLessThan(1.0);
    expect(surface.isOnKerb).toBe(false);
  });

  it('blends grip gradually instead of snapping', () => {
    const surface = new SurfaceSystem();
    const firstStep = surface.update(HALF_ROAD + 12, HALF_ROAD);
    expect(firstStep.grip).toBeLessThan(1.0);
    expect(firstStep.grip).toBeGreaterThan(0.46);

    const settled = settle(surface, HALF_ROAD + 12, HALF_ROAD);
    expect(settled.grip).toBeLessThan(firstStep.grip);
  });

  it('applies the wet grip modifier and resets cleanly', () => {
    const surface = new SurfaceSystem();
    surface.wetGripModifier = 0.5;
    const wetGrip = settle(surface, 0, HALF_ROAD).grip;
    expect(wetGrip).toBeCloseTo(0.5, 1);

    surface.reset();
    expect(surface.effectiveGrip).toBe(1.0);
    expect(surface.wetGripModifier).toBe(1.0);
    expect(surface.currentSurface).toBe(SurfaceType.ASPHALT);
  });
});
