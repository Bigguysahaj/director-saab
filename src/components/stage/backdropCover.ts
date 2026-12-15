/** The backdrop plane in StageScene. Cover math has to use the same size. */
export const BACKDROP_WALL = { width: 12, height: 8 };

/**
 * Cover-fit an image onto the backdrop wall: fill the wall, crop the overflow
 * equally from both sides of the long axis, never stretch.
 * three.js `repeat` is the fraction of the image that stays visible.
 */
export function backdropCover(imageWidth: number, imageHeight: number): { repeat: [number, number]; offset: [number, number] } {
  const wallAspect = BACKDROP_WALL.width / BACKDROP_WALL.height;
  const imageAspect = imageWidth / imageHeight;
  if (imageAspect > wallAspect) {
    const repeatX = wallAspect / imageAspect;
    return { repeat: [repeatX, 1], offset: [(1 - repeatX) / 2, 0] };
  }
  const repeatY = imageAspect / wallAspect;
  return { repeat: [1, repeatY], offset: [0, (1 - repeatY) / 2] };
}
