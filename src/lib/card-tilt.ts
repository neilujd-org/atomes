// The card effect of the Book page cover (ATO-266): where the pointer is on
// the cover gives its tilt and the place of its light. `x` and `y` go from -1
// to 1 (the CSS turns them into angles: rotateX and rotateY); the side under
// the pointer goes back. The light is at the pointer, in % of the cover.
export interface CardTilt {
  x: number;
  y: number;
  lightX: number;
  lightY: number;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const part = (from: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, from / size)) : 0.5);

export function cardTilt(pointerX: number, pointerY: number, { left, top, width, height }: Box): CardTilt {
  const across = part(pointerX - left, width);
  const down = part(pointerY - top, height);
  return { x: 1 - 2 * down, y: 2 * across - 1, lightX: across * 100, lightY: down * 100 };
}
