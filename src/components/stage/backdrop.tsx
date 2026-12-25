"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";

export const BACKDROP_COLOR = "#e8e2d6";
// Chroma green for keying the captured clip in an editor.
export const GREEN_SCREEN_COLOR = "#00b140";

export type Backdrop = { kind: "plain" } | { kind: "green" } | { kind: "image"; url: string };

/** Backdrop wall with a user-dropped image, scaled to cover the 12x8 wall
 * (cropped, not stretched). Unlit so the plate reads as-is on camera. */
export function ImageBackdropWall({ url }: { url: string }) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let tex: THREE.Texture | null = null;
    let cancelled = false;
    new THREE.TextureLoader().load(url, (t) => {
      if (cancelled) return t.dispose();
      t.colorSpace = THREE.SRGBColorSpace;
      const img = t.image as { width: number; height: number };
      const wallAspect = 12 / 8;
      const imgAspect = img.width / img.height;
      if (imgAspect > wallAspect) {
        t.repeat.set(wallAspect / imgAspect, 1);
        t.offset.set((1 - t.repeat.x) / 2, 0);
      } else {
        t.repeat.set(1, imgAspect / wallAspect);
        t.offset.set(0, (1 - t.repeat.y) / 2);
      }
      tex = t;
      setTexture(t);
    });
    return () => {
      cancelled = true;
      tex?.dispose();
    };
  }, [url]);
  // Mount only once loaded: adding a map to an already-compiled material
  // doesn't recompile its shader, so it would render without the texture.
  if (!texture) return null;
  return (
    <mesh position={[0, 4, -2.89]}>
      <planeGeometry args={[12, 8]} />
      <meshBasicMaterial key={texture.uuid} map={texture} toneMapped={false} />
    </mesh>
  );
}
