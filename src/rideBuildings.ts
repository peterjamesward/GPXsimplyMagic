import * as THREE from "three";
import { createRouteConstraintIndex } from "./routeConstraints";
import { getBuildingGroundBaseY } from "./buildingGeometry";
import type { OpenStreetMapBuilding } from "./openStreetMap";
import type { RideTerrainChunk } from "./riderScene";
import type { TerrainMeshData } from "./terrainGeometry";
import type { TrackMeshData } from "./trackGeometry";

const getBuildingBounds = (building: OpenStreetMapBuilding): Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }> =>
  building.points.reduce((bounds, point) => ({
    minX: Math.min(bounds.minX, point.x),
    maxX: Math.max(bounds.maxX, point.x),
    minZ: Math.min(bounds.minZ, point.z),
    maxZ: Math.max(bounds.maxZ, point.z),
  }), {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  });

export const createRideMappedBuildings = (
  chunk: RideTerrainChunk,
  terrain: TerrainMeshData,
  geometry: TrackMeshData,
  buildings: readonly OpenStreetMapBuilding[],
  routeIndex: ReturnType<typeof createRouteConstraintIndex>,
): THREE.Group => {
  const group = new THREE.Group();
  const scale = geometry.projection.sceneUnitsPerMeter;
  const windowMaterial = new THREE.MeshPhysicalMaterial({ color: "#405861", roughness: 0.25, metalness: 0.35, side: THREE.DoubleSide });
  const windowGeometry = new THREE.PlaneGeometry(0.72 * scale, 0.9 * scale);
  buildings.forEach((building) => {
    const footprint = building.points.slice(0, -1);
    if (footprint.length < 3) return;
    if (routeIndex.overlapsRoad(footprint, geometry.roadHalfWidth)) return;
    const bounds = getBuildingBounds(building);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    if (
      centerX < chunk.bounds.minX || centerX >= chunk.bounds.maxX ||
      centerZ < chunk.bounds.minZ || centerZ >= chunk.bounds.maxZ
    ) {
      return;
    }

    const shape = new THREE.Shape();
    footprint.forEach((point, index) => {
      const x = point.x - centerX;
      const z = point.z - centerZ;
      if (index === 0) shape.moveTo(x, -z);
      else shape.lineTo(x, -z);
    });
    shape.closePath();
    (building.holes ?? []).forEach((hole) => {
      const path = new THREE.Path();
      hole.slice(0, -1).forEach((point, index) => {
        const x = point.x - centerX;
        const z = point.z - centerZ;
        if (index === 0) path.moveTo(x, -z);
        else path.lineTo(x, -z);
      });
      path.closePath();
      shape.holes.push(path);
    });
    const height = Math.max((building.heightMeters ?? 7) * scale * 2, 0.8 * scale);
    const baseHeight = terrain.sampleHeightAt(centerX, centerZ);
    const groundBaseY = getBuildingGroundBaseY(baseHeight, scale);
    const meshGeometry = new THREE.ExtrudeGeometry(shape, {
      depth: height + baseHeight - groundBaseY,
      bevelEnabled: true,
      bevelSegments: 1,
      bevelThickness: 0.08 * scale,
      bevelSize: 0.08 * scale,
      curveSegments: 2,
    });
    meshGeometry.rotateX(-Math.PI / 2);
    const wallMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(...building.wallColor, THREE.SRGBColorSpace),
      roughness: 0.86,
      side: THREE.DoubleSide,
    });
    const roofMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(...building.roofColor, THREE.SRGBColorSpace),
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const buildingMesh = new THREE.Mesh(meshGeometry, [wallMaterial, roofMaterial]);
    buildingMesh.position.set(centerX, groundBaseY, centerZ);
    buildingMesh.castShadow = true;
    buildingMesh.receiveShadow = true;
    group.add(buildingMesh);

    const wallHeight = height * 0.74;
    footprint.forEach((point, index) => {
      const next = footprint[(index + 1) % footprint.length];
      const dx = next.x - point.x;
      const dz = next.z - point.z;
      const edgeLength = Math.hypot(dx, dz);
      const windowWidth = 0.72 * scale;
      if (edgeLength < windowWidth * 3) return;
      const count = Math.min(7, Math.floor(edgeLength / (1.8 * scale)));
      for (let windowIndex = 0; windowIndex < count; windowIndex += 1) {
        const progress = (windowIndex + 0.5) / count;
        const midpointX = point.x + dx * progress;
        const midpointZ = point.z + dz * progress;
        const outwardX = midpointX - centerX;
        const outwardZ = midpointZ - centerZ;
        const outwardLength = Math.hypot(outwardX, outwardZ) || 1;
        const window = new THREE.Mesh(windowGeometry, windowMaterial);
        window.position.set(
          midpointX + (outwardX / outwardLength) * 0.003 * scale,
          baseHeight + wallHeight * 0.58,
          midpointZ + (outwardZ / outwardLength) * 0.003 * scale,
        );
        window.rotation.y = Math.atan2(outwardX, outwardZ);
        window.castShadow = false;
        group.add(window);
      }
    });
  });
  return group;
};