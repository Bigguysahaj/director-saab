import { cleanup, render } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { ImageBackdropWall } from "./backdrop";

afterEach(cleanup);

// The wall is 12 x 8.
it.each([
  ["wide", 2400, 800, [0.5, 1], [0.25, 0]],
  ["tall", 800, 1600, [1, 1 / 3], [0, 1 / 3]],
  ["same shape", 1200, 800, [1, 1], [0, 0]],
])("crops a %s backdrop evenly from both sides instead of stretching it", (_, width, height, repeat, offset) => {
  vi.spyOn(console, "error").mockImplementation(() => {}); // React DOM doesn't know the 3D tags
  const texture = new THREE.Texture({ width, height } as unknown as HTMLImageElement);
  vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation((_url, onLoad) => {
    onLoad?.(texture as THREE.Texture<HTMLImageElement>);
    return texture as THREE.Texture<HTMLImageElement>;
  });
  render(<ImageBackdropWall url="/plate.png" />);
  expect(texture.repeat.toArray()).toEqual(repeat.map((n) => expect.closeTo(n)));
  expect(texture.offset.toArray()).toEqual(offset.map((n) => expect.closeTo(n)));
});
