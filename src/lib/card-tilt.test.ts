import { describe, expect, it } from 'vitest';
import { cardTilt } from './card-tilt';

const box = { left: 100, top: 50, width: 200, height: 300 };

describe('cardTilt', () => {
  it('rests flat with the light in the middle when the pointer is at the centre', () => {
    expect(cardTilt(200, 200, box)).toEqual({ x: 0, y: 0, lightX: 50, lightY: 50 });
  });

  it('presses the corner under the pointer away and puts the light there', () => {
    // Top right: the top goes back (rotateX +), the right side goes back (rotateY +).
    expect(cardTilt(300, 50, box)).toEqual({ x: 1, y: 1, lightX: 100, lightY: 0 });
    // Bottom left: the opposite.
    expect(cardTilt(100, 350, box)).toEqual({ x: -1, y: -1, lightX: 0, lightY: 100 });
  });

  it('goes half way at half the distance to an edge', () => {
    expect(cardTilt(250, 125, box)).toEqual({ x: 0.5, y: 0.5, lightX: 75, lightY: 25 });
  });

  it('stops at the edge for a pointer outside the cover', () => {
    expect(cardTilt(900, -40, box)).toEqual({ x: 1, y: 1, lightX: 100, lightY: 0 });
  });

  it('rests for a cover with no size', () => {
    expect(cardTilt(10, 10, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0, lightX: 50, lightY: 50 });
  });
});
