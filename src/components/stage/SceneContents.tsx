"use client";

import * as THREE from "three";
import { type JointKey, type SceneObject } from "./types";
import { DEFAULT_MANNEQUIN_COLOR, STAGE_PALETTE } from "@/lib/stageColors";
import { interpolatePose, interpolateTransform } from "./keyframes";
import { Mannequin } from "./Mannequin";
import { BACKDROP_COLOR, GREEN_SCREEN_COLOR, ImageBackdropWall, type Backdrop } from "./backdrop";
import { ShapeProp, Purse, LightStand, WindMachine, CameraMarker } from "./sceneObjects";
import { DEFAULT_SIZE, DEFAULT_FOV, PURSE_SIZE } from "./sceneDefaults";

const PALETTE = STAGE_PALETTE.map((c) => c.hex);

export type SceneContentsProps = {
  objects: SceneObject[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  objRef: (id: number, obj: THREE.Object3D | null) => void;
  lookingThroughId: number | null;
  cameraRef?: React.Ref<THREE.PerspectiveCamera>;
  playheadTime: number;
  poseModeId: number | null;
  activeJoint: JointKey | null;
  onSelectJoint: (joint: JointKey) => void;
  jointRef: (mannequinId: number, joint: JointKey, obj: THREE.Object3D | null) => void;
  backdrop: Backdrop;
};

/** The room shell (lights, walls, floor) plus every scene object. Box/ball/
 * mannequin render at their keyframe-interpolated transform when they have
 * keyframes, falling back to their static position/rotation otherwise —
 * computed here, declaratively, so there's nothing imperative fighting the
 * gizmo mid-drag (see the keyframe-aware branch of syncSelectedTransform in
 * StageScene for why that matters). */
export function SceneContents({
  objects,
  selectedId,
  onSelect,
  objRef,
  lookingThroughId,
  cameraRef,
  playheadTime,
  poseModeId,
  activeJoint,
  onSelectJoint,
  jointRef,
  backdrop,
}: SceneContentsProps) {
  // Green screen covers wall + floor (a cyc), so the whole set keys out.
  // Wall is unlit (flat, even key); floor stays lit so contact shadows read.
  const floorColor = backdrop.kind === "green" ? GREEN_SCREEN_COLOR : BACKDROP_COLOR;
  return (
    <>
      <hemisphereLight args={[BACKDROP_COLOR, "#3a352c", 0.8]} />
      <ambientLight intensity={0.4} />

      {/* backdrop wall */}
      <mesh position={[0, 4, -3]} receiveShadow>
        <boxGeometry args={[12, 8, 0.2]} />
        {backdrop.kind === "green" ? (
          <meshBasicMaterial key="green" color={GREEN_SCREEN_COLOR} toneMapped={false} />
        ) : (
          <meshStandardMaterial key="lit" color={BACKDROP_COLOR} roughness={1} />
        )}
      </mesh>
      {backdrop.kind === "image" && <ImageBackdropWall url={backdrop.url} />}
      {/* floor */}
      <mesh position={[0, 0, 0]} receiveShadow>
        <boxGeometry args={[12, 0.2, 8]} />
        <meshStandardMaterial color={floorColor} roughness={1} />
      </mesh>

      {objects.map((o) => {
        const common = { id: o.id, selected: o.id === selectedId, onSelect, objRef };
        const kf = o.keyframes?.length ? interpolateTransform(o.keyframes, playheadTime) : null;
        const displayPosition = kf?.position ?? o.position;
        const displayRotation = kf?.rotation ?? o.rotation;

        if (o.kind === "box" || o.kind === "ball") {
          return (
            <ShapeProp
              key={o.id}
              {...common}
              shape={o.kind}
              position={displayPosition}
              rotation={displayRotation}
              color={o.color ?? PALETTE[0]}
              size={o.size ?? DEFAULT_SIZE[o.kind]}
              length={o.length}
              breadth={o.breadth}
            />
          );
        }
        if (o.kind === "purse") {
          return (
            <Purse
              key={o.id}
              {...common}
              position={displayPosition}
              rotation={displayRotation}
              color={o.color ?? PALETTE[0]}
              height={o.size ?? PURSE_SIZE.height}
              length={o.length ?? PURSE_SIZE.length}
              breadth={o.breadth ?? PURSE_SIZE.breadth}
            />
          );
        }
        if (o.kind === "light") {
          return <LightStand key={o.id} {...common} position={o.position} rotation={o.rotation} />;
        }
        if (o.kind === "wind") {
          return <WindMachine key={o.id} {...common} position={o.position} rotation={o.rotation} />;
        }
        if (o.kind === "mannequin") {
          return (
            <Mannequin
              key={o.id}
              {...common}
              position={displayPosition}
              rotation={displayRotation}
              color={o.color ?? DEFAULT_MANNEQUIN_COLOR}
              pose={interpolatePose(o.keyframes, playheadTime) ?? o.pose}
              poseMode={o.id === poseModeId}
              activeJoint={o.id === poseModeId ? activeJoint : null}
              onSelectJoint={onSelectJoint}
              jointRef={(joint, obj) => jointRef(o.id, joint, obj)}
            />
          );
        }
        return (
          <CameraMarker
            key={o.id}
            {...common}
            position={displayPosition}
            rotation={displayRotation}
            lookingThrough={o.id === lookingThroughId}
            fov={o.fov ?? DEFAULT_FOV}
            camRef={cameraRef}
          />
        );
      })}
    </>
  );
}
