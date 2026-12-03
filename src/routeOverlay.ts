import * as THREE from "three";
import type { TrackMeshData } from "./trackGeometry";

export const createRouteOverlay = (geometry: TrackMeshData, color: THREE.ColorRepresentation): THREE.Line => {
  const positions = geometry.routePoints.flatMap(({ x, y, z }) => [
    x,
    y + geometry.projection.sceneUnitsPerMeter * 0.3,
    z,
  ]);
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  lineGeometry.computeBoundingSphere();
  const material = new THREE.LineBasicMaterial({
    color,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.98,
  });
  const line = new THREE.Line(lineGeometry, material);
  line.name = "route-comparison-overlay";
  line.renderOrder = 20;
  return line;
};

export const disposeRouteOverlay = (line: THREE.Line | null): void => {
  if (line === null) return;
  line.geometry.dispose();
  (line.material as THREE.Material).dispose();
};