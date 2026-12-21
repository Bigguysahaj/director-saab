"use client";

import * as THREE from "three";
import { type ThreeEvent } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { PerspectiveCamera } from "@react-three/drei";
import { type Vec3 } from "./types";

export const PROP_COLOR = "#2a2a28";
export const PURSE_WALL = 0.012;

export type ItemProps = {
  id: number;
  selected: boolean;
  onSelect: (id: number) => void;
  objRef: (id: number, obj: THREE.Object3D | null) => void;
};

export function ShapeProp({ id, shape, position, rotation, color, size, length, breadth, selected, onSelect, objRef }: ItemProps & {
  shape: "box" | "ball";
  position: Vec3;
  rotation: Vec3;
  color: string;
  size: number;
  length?: number;
  breadth?: number;
}) {
  return (
    <mesh
      ref={(mesh) => objRef(id, mesh)}
      position={position}
      rotation={rotation}
      castShadow
      receiveShadow
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect(id);
      }}
    >
      {shape === "box" ? (
        <boxGeometry args={[length ?? size, size, breadth ?? size]} />
      ) : (
        <sphereGeometry args={[size, 32, 32]} />
      )}
      <meshStandardMaterial
        color={color}
        roughness={0.5}
        metalness={0.05}
        emissive={selected ? "#ffffff" : "#000000"}
        emissiveIntensity={selected ? 0.15 : 0}
      />
    </mesh>
  );
}

/**
 * Open-top hollow bag (floor + four walls + a strap), for shots from inside
 * it looking up — a solid box would back-face cull and the camera would see
 * straight through it. Walls are double-sided so the interior reads from
 * inside. The group origin is the bag's floor center, so it sits at y=0.
 */
export function Purse({ id, position, rotation, color, height, length, breadth, selected, onSelect, objRef }: ItemProps & {
  position: Vec3;
  rotation: Vec3;
  color: string;
  height: number;
  length: number;
  breadth: number;
}) {
  const t = PURSE_WALL;
  const panels: { pos: Vec3; dims: Vec3 }[] = [
    { pos: [0, t / 2, 0], dims: [length, t, breadth] },
    { pos: [0, height / 2, breadth / 2 - t / 2], dims: [length, height, t] },
    { pos: [0, height / 2, -breadth / 2 + t / 2], dims: [length, height, t] },
    { pos: [length / 2 - t / 2, height / 2, 0], dims: [t, height, breadth] },
    { pos: [-length / 2 + t / 2, height / 2, 0], dims: [t, height, breadth] },
  ];
  const material = (
    <meshStandardMaterial
      color={color}
      roughness={0.6}
      side={THREE.DoubleSide}
      emissive={selected ? "#ffffff" : "#000000"}
      emissiveIntensity={selected ? 0.15 : 0}
    />
  );
  return (
    <group
      ref={(g) => objRef(id, g)}
      position={position}
      rotation={rotation}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect(id);
      }}
    >
      {panels.map(({ pos, dims }, i) => (
        <mesh key={i} position={pos} castShadow receiveShadow>
          <boxGeometry args={dims} />
          {material}
        </mesh>
      ))}
      {/* strap: half-torus arching over the opening along X */}
      <mesh position={[0, height, 0]} castShadow>
        <torusGeometry args={[length * 0.32, 0.012, 8, 24, Math.PI]} />
        {material}
      </mesh>
    </group>
  );
}

/**
 * A softbox-on-a-stand light. The spotlight's target is a plain Object3D
 * nested in the same group (not a fixed world coordinate) so the beam turns
 * with the stand instead of always pointing at a hardcoded spot — that's
 * what makes the rotate gizmo actually re-aim the light.
 */
export function LightStand({ id, position, rotation, selected, onSelect, objRef }: ItemProps & {
  position: Vec3;
  rotation: Vec3;
}) {
  const spotRef = useRef<THREE.SpotLight>(null);
  const targetRef = useRef<THREE.Object3D>(null);

  useEffect(() => {
    if (spotRef.current && targetRef.current) {
      spotRef.current.target = targetRef.current;
    }
  }, []);

  return (
    <group
      ref={(g) => objRef(id, g)}
      position={position}
      rotation={rotation}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect(id);
      }}
    >
      {/* tripod pole */}
      <mesh position={[0, 0.9, 0]} castShadow>
        <cylinderGeometry args={[0.04, 0.04, 1.8, 12]} />
        <meshStandardMaterial
          color={PROP_COLOR}
          roughness={0.6}
          emissive={selected ? "#ffffff" : "#000000"}
          emissiveIntensity={selected ? 0.15 : 0}
        />
      </mesh>
      {/* softbox head, tilted toward the set */}
      <mesh position={[0, 1.9, 0.15]} rotation={[-0.5, 0, 0]} castShadow>
        <boxGeometry args={[0.9, 0.9, 0.15]} />
        <meshStandardMaterial color="#f2f2f0" roughness={0.9} />
      </mesh>
      <spotLight ref={spotRef} position={[0, 1.9, 0.15]} angle={0.6} penumbra={0.8} intensity={30} castShadow />
      {/* aim point, forward and down from the head — moves with the group's rotation */}
      <object3D ref={targetRef} position={[0, 0.6, 3]} />
    </group>
  );
}

/** A Ritter-style fan: stand + round cage, with an arrow along local +Z showing the blow direction. */
export function WindMachine({ id, position, rotation, selected, onSelect, objRef }: ItemProps & {
  position: Vec3;
  rotation: Vec3;
}) {
  const mat = (
    <meshStandardMaterial color={PROP_COLOR} roughness={0.6} emissive={selected ? "#ffffff" : "#000000"} emissiveIntensity={selected ? 0.15 : 0} />
  );
  return (
    <group
      ref={(g) => objRef(id, g)}
      position={position}
      rotation={rotation}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect(id);
      }}
    >
      <mesh position={[0, 0.43, 0]} castShadow>
        <cylinderGeometry args={[0.045, 0.06, 0.76, 16]} />
        {mat}
      </mesh>
      <mesh position={[0, 0.04, 0]} castShadow>
        <cylinderGeometry args={[0.29, 0.32, 0.08, 32]} />
        {mat}
      </mesh>
      <group position={[0, 1.15, 0]}>
        {/* Yoke supports the head at its side pivots. */}
        <mesh position={[0, -0.36, 0]} castShadow>
          <boxGeometry args={[0.86, 0.045, 0.08]} />
          {mat}
        </mesh>
        {[-1, 1].map((side) => (
          <group key={side}>
            <mesh position={[side * 0.41, -0.18, 0]} castShadow>
              <boxGeometry args={[0.045, 0.36, 0.08]} />
              {mat}
            </mesh>
            <mesh position={[side * 0.4, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.055, 0.055, 0.09, 16]} />
              {mat}
            </mesh>
          </group>
        ))}
        {/* Motor and hub share the blade axis, along local +Z. */}
        <mesh position={[0, 0, -0.16]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.105, 0.105, 0.25, 24]} />
          {mat}
        </mesh>
        {[0, 1, 2].map((blade) => (
          <group key={blade} rotation={[0, 0, blade * Math.PI * 2 / 3]}>
            <mesh position={[0.07, 0.18, 0]} rotation={[0.12, 0.15, -0.35]} scale={[0.105, 0.18, 0.018]} castShadow>
              <sphereGeometry args={[1, 20, 12]} />
              <meshStandardMaterial color="#a9b3b8" metalness={0.55} roughness={0.4} />
            </mesh>
          </group>
        ))}
        <mesh position={[0, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.075, 0.075, 0.1, 24]} />
          {mat}
        </mesh>
        {/* Torus geometry already lies in XY: both guards face +Z. */}
        {[-0.09, 0.11].map((depth) => (
          <group key={depth} position={[0, 0, depth]}>
            {[0.12, 0.23, 0.36].map((radius) => (
              <mesh key={radius}>
                <torusGeometry args={[radius, radius === 0.36 ? 0.018 : 0.006, 6, 48]} />
                {mat}
              </mesh>
            ))}
            {Array.from({ length: 8 }, (_, spoke) => (
              <mesh key={spoke} rotation={[0, 0, spoke * Math.PI / 8]}>
                <cylinderGeometry args={[0.005, 0.005, 0.72, 6]} />
                {mat}
              </mesh>
            ))}
          </group>
        ))}
        {Array.from({ length: 8 }, (_, strut) => {
          const angle = strut * Math.PI / 4;
          return (
            <mesh key={strut} position={[Math.cos(angle) * 0.36, Math.sin(angle) * 0.36, 0.01]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.008, 0.008, 0.2, 6]} />
              {mat}
            </mesh>
          );
        })}
      </group>
      {/* blow direction */}
      <mesh position={[0, 1.15, 0.65]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.02, 0.02, 0.5, 8]} />
        <meshBasicMaterial color="#7fc8ff" />
      </mesh>
      <mesh position={[0, 1.15, 0.95]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.07, 0.15, 12]} />
        <meshBasicMaterial color="#7fc8ff" />
      </mesh>
    </group>
  );
}

/** A simple camera-shaped marker. Its own PerspectiveCamera becomes the
 * active view while "looking through" it — a full viewport swap (not a
 * picture-in-picture), so the main camera and OrbitControls step aside
 * while this one is active. `camRef` exposes the live THREE.PerspectiveCamera
 * so camera-move presets can drive its FOV directly. */
export function CameraMarker({ id, position, rotation, selected, onSelect, objRef, lookingThrough, fov, camRef }: ItemProps & {
  position: Vec3;
  rotation: Vec3;
  lookingThrough: boolean;
  fov: number;
  camRef?: React.Ref<THREE.PerspectiveCamera>;
}) {
  return (
    <group
      ref={(g) => objRef(id, g)}
      position={position}
      rotation={rotation}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect(id);
      }}
    >
      {/* body + lens, hidden while looking through this camera's own view */}
      <group visible={!lookingThrough}>
        <mesh castShadow>
          <boxGeometry args={[0.35, 0.25, 0.3]} />
          <meshStandardMaterial
            color="#1c1c1a"
            roughness={0.4}
            emissive={selected ? "#ffffff" : "#000000"}
            emissiveIntensity={selected ? 0.2 : 0}
          />
        </mesh>
        <mesh position={[0, 0, -0.28]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <coneGeometry args={[0.12, 0.22, 16]} />
          <meshStandardMaterial color="#333330" roughness={0.3} metalness={0.4} />
        </mesh>
      </group>
      {/* PerspectiveCamera looks down local -Z by default, same direction the lens cone points */}
      {/* near=0.01 so the camera can sit inside a purse without clipping its walls */}
      <PerspectiveCamera ref={camRef} makeDefault={lookingThrough} fov={fov} near={0.01} />
    </group>
  );
}
