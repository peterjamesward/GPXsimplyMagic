import { getTerrainAreaBounds } from "./terrainGeometry";
import type { TrackMeshData } from "./trackGeometry";
import {
  getGeographicOffsetMeters,
  getGeographicPointFromOffset,
  getShortestLongitudeDeltaDegrees,
  normalizeLongitude,
} from "./geography";
import { getElementPolygons, type GeographicPoint, type RawPolygonElement } from "./openStreetMapPolygons";

export type LandUseCategory = "water" | "farmland" | "woodland" | "grassland" | "residential" | "industrial" | "bare";
export type MapColor = readonly [number, number, number];
export type RoadDrivingSide = "left" | "right";
export type MapPoint = Readonly<{ x: number; z: number }>;
export type OpenStreetMapArea = Readonly<{
  category: LandUseCategory;
  treesAllowed: boolean;
  points: readonly MapPoint[];
  holes?: readonly (readonly MapPoint[])[];
  bounds: Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
}>;
export type OpenStreetMapBuilding = Readonly<{
  points: readonly MapPoint[];
  holes?: readonly (readonly MapPoint[])[];
  heightMeters: number | null;
  wallColor: MapColor;
  roofColor: MapColor;
}>;
export type OpenStreetMapRoad = Readonly<{
  points: readonly MapPoint[];
  highway: string;
  surface: string | null;
  bounds: Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
}>;
export type OpenStreetMapFeatures = Readonly<{
  areas: readonly OpenStreetMapArea[];
  buildings: readonly OpenStreetMapBuilding[];
  roads: readonly OpenStreetMapRoad[];
  drivingSide: RoadDrivingSide | null;
}>;
export type GeographicBounds = Readonly<{ south: number; west: number; north: number; east: number }>;

type RawElement = Readonly<RawPolygonElement & {
  id: number;
  tags?: Readonly<Record<string, string>>;
}>;
type LandUseStyle = Readonly<{ color: MapColor; priority: number }>;

const overpassEndpoint = "https://overpass.nextgis.com/my-IllGcn5yk6k3nwxLVeFWw1CRGLt6SD54/api/interpreter";
const maximumLatitude = 85.05112878;
const requestTimeoutMilliseconds = 20_000;
const leftDrivingCountryCodes = new Set([
  "AG", "AI", "AU", "BB", "BD", "BM", "BN", "BS", "BT", "BW", "BZ", "CC", "CK", "CX", "CY", "DM", "FJ", "FK",
  "GD", "GG", "GI", "GY", "HK", "ID", "IE", "IM", "IN", "IO", "JM", "JE", "JP", "KE", "KI", "KN", "KY", "LC",
  "LK", "LS", "MO", "MS", "MT", "MU", "MV", "MW", "MY", "MZ", "NA", "NF", "NP", "NR", "NU", "NZ", "PG",
  "PK", "PN", "SB", "SC", "SG", "SH", "SR", "SZ", "TC", "TH", "TL", "TO", "TT", "TV", "TZ", "UG",
  "VC", "VG", "WS", "ZA", "ZM", "ZW", "GB",
]);
const defaultWallColor: MapColor = Object.freeze([0.68, 0.59, 0.44]);
const defaultRoofColor: MapColor = Object.freeze([0.38, 0.18, 0.12]);

const landUseStyles: Readonly<Record<LandUseCategory, LandUseStyle>> = Object.freeze({
  water: { color: Object.freeze([0.2, 0.46, 0.68] as const), priority: 7 },
  woodland: { color: Object.freeze([0.12, 0.32, 0.16] as const), priority: 6 },
  farmland: { color: Object.freeze([0.55, 0.62, 0.3] as const), priority: 5 },
  grassland: { color: Object.freeze([0.33, 0.52, 0.25] as const), priority: 4 },
  residential: { color: Object.freeze([0.58, 0.54, 0.46] as const), priority: 3 },
  industrial: { color: Object.freeze([0.47, 0.47, 0.44] as const), priority: 2 },
  bare: { color: Object.freeze([0.58, 0.52, 0.42] as const), priority: 1 },
});

const knownColors: Readonly<Record<string, string>> = Object.freeze({
  black: "#303030",
  white: "#f2f0e9",
  red: "#a84335",
  green: "#52734d",
  blue: "#486b91",
  brown: "#795548",
  grey: "#85827c",
  gray: "#85827c",
  beige: "#c9b99a",
  yellow: "#d2b64c",
  orange: "#c77d45",
  cream: "#e8ddc0",
});

export const emptyOpenStreetMapFeatures: OpenStreetMapFeatures = Object.freeze({
  areas: Object.freeze([]),
  buildings: Object.freeze([]),
  roads: Object.freeze([]),
  drivingSide: null,
});

export const getOpenStreetMapBounds = (geometry: TrackMeshData): readonly GeographicBounds[] => {
  const area = getTerrainAreaBounds(geometry);
  const { projection } = geometry;
  const firstCorner = getGeographicPointFromOffset(
    { latitude: projection.centerLatitude, longitude: projection.centerLongitude },
    { east: -area.minX / projection.sceneUnitsPerMeter, north: area.minZ / projection.sceneUnitsPerMeter },
  );
  const secondCorner = getGeographicPointFromOffset(
    { latitude: projection.centerLatitude, longitude: projection.centerLongitude },
    { east: -area.maxX / projection.sceneUnitsPerMeter, north: area.maxZ / projection.sceneUnitsPerMeter },
  );
  const south = Math.max(-maximumLatitude, Math.min(maximumLatitude, firstCorner.latitude));
  const north = Math.max(-maximumLatitude, Math.min(maximumLatitude, secondCorner.latitude));
  const firstLongitude = projection.centerLongitude +
    getShortestLongitudeDeltaDegrees(projection.centerLongitude, firstCorner.longitude);
  const secondLongitude = projection.centerLongitude +
    getShortestLongitudeDeltaDegrees(projection.centerLongitude, secondCorner.longitude);
  const west = Math.min(firstLongitude, secondLongitude);
  const east = Math.max(firstLongitude, secondLongitude);

  if (east - west >= 360) {
    return Object.freeze([Object.freeze({ south, west: -180, north, east: 180 })]);
  }

  const westWorld = Math.floor((west + 180) / 360);
  const eastWorld = Math.floor((east + 180) / 360);
  if (westWorld === eastWorld) {
    return Object.freeze([Object.freeze({ south, west: normalizeLongitude(west), north, east: normalizeLongitude(east) })]);
  }

  return Object.freeze([
    Object.freeze({ south, west: normalizeLongitude(west), north, east: 180 }),
    Object.freeze({ south, west: -180, north, east: normalizeLongitude(east) }),
  ]);
};

const formatBounds = ({ south, west, north, east }: GeographicBounds): string =>
  `${south.toFixed(6)},${west.toFixed(6)},${north.toFixed(6)},${east.toFixed(6)}`;

export const createOpenStreetMapQuery = (bounds: GeographicBounds, countryCenter?: GeographicPoint): string => {
  const box = formatBounds(bounds);
  const center = countryCenter ?? Object.freeze({ lat: (bounds.south + bounds.north) / 2, lon: (bounds.west + bounds.east) / 2 });
  const countryQuery = `is_in(${center.lat.toFixed(6)},${normalizeLongitude(center.lon).toFixed(6)});area._["admin_level"="2"];rel(pivot);out tags;`;
  const featuresQuery = `(way["landuse"~"^(residential|farmland|farmyard|orchard|vineyard|forest|grass|meadow|industrial|commercial|retail|construction|quarry|cemetery|recreation_ground|allotments|greenhouse_horticulture|reservoir)$"](${box});relation["landuse"~"^(residential|farmland|farmyard|orchard|vineyard|forest|grass|meadow|industrial|commercial|retail|construction|quarry|cemetery|recreation_ground|allotments|greenhouse_horticulture|reservoir)$"](${box});way["natural"~"^(water|wood|grassland|scrub|heath|wetland|bare_rock|sand)$"](${box});relation["natural"~"^(water|wood|grassland|scrub|heath|wetland|bare_rock|sand)$"](${box});way["leisure"~"^(park|garden|golf_course|recreation_ground)$"](${box});relation["leisure"~"^(park|garden|golf_course|recreation_ground)$"](${box});way["waterway"="riverbank"](${box});relation["waterway"="riverbank"](${box});way["building"]["building"!="no"](${box});relation["building"]["building"!="no"](${box});way["building:part"](${box});relation["building:part"](${box});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|road|cycleway|path|footway|pedestrian|bridleway)$"](${box}););out geom;`;
  return `[out:json][timeout:20][maxsize:100000000];${countryQuery}${featuresQuery}`;
};

const toScenePoint = (point: GeographicPoint, geometry: TrackMeshData): MapPoint => {
  const { projection } = geometry;
  const offset = getGeographicOffsetMeters(
    { latitude: projection.centerLatitude, longitude: projection.centerLongitude },
    { latitude: point.lat, longitude: point.lon },
  );
  return Object.freeze({
    x: -offset.east * projection.sceneUnitsPerMeter,
    z: offset.north * projection.sceneUnitsPerMeter,
  });
};

const getLandUseCategory = (tags: Readonly<Record<string, string>>): LandUseCategory | null => {
  const landuse = tags.landuse;
  const natural = tags.natural;
  const leisure = tags.leisure;

  if (natural === "water" || natural === "wetland" || tags.waterway === "riverbank" || landuse === "reservoir") {
    return "water";
  }
  if (landuse === "forest" || natural === "wood" || natural === "scrub" || natural === "heath") {
    return "woodland";
  }
  if (["farmland", "farmyard", "orchard", "vineyard", "allotments", "greenhouse_horticulture"].includes(landuse ?? "")) {
    return "farmland";
  }
  if (["grassland", "grass", "meadow"].includes(natural ?? "") || ["grass", "meadow"].includes(landuse ?? "") || ["park", "garden", "golf_course", "recreation_ground"].includes(leisure ?? "")) {
    return "grassland";
  }
  if (landuse === "residential") {
    return "residential";
  }
  if (["industrial", "commercial", "retail", "construction", "quarry", "cemetery"].includes(landuse ?? "")) {
    return "industrial";
  }
  if (["bare_rock", "sand"].includes(natural ?? "")) {
    return "bare";
  }
  return null;
};

const allowsTreeScenery = (tags: Readonly<Record<string, string>>): boolean =>
  ["forest", "orchard"].includes(tags.landuse ?? "") ||
  ["wood", "scrub"].includes(tags.natural ?? "") ||
  ["park", "garden", "cemetery"].includes(tags.leisure ?? "") ||
  tags.landuse === "cemetery";

const getHeightMeters = (tags: Readonly<Record<string, string>>): number | null => {
  const height = tags.height?.trim().match(/^(\d+(?:\.\d+)?)\s*(m|metres?|meters?|ft|feet|')?$/i);
  if (height !== undefined && height !== null) {
    const amount = Number(height[1]);
    const meters = ["ft", "feet", "'"].includes((height[2] ?? "").toLowerCase()) ? amount * 0.3048 : amount;
    return Number.isFinite(meters) && meters > 0 ? Math.min(70, meters) : null;
  }
  const levels = Number(tags["building:levels"]);
  return Number.isFinite(levels) && levels > 0 ? Math.min(70, levels * 3) : null;
};

const parseColor = (value: string | undefined, fallback: MapColor): MapColor => {
  if (value === undefined) {
    return fallback;
  }
  const normalized = (knownColors[value.trim().toLowerCase()] ?? value.trim()).toLowerCase();
  const hex = normalized.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex === undefined) {
    return fallback;
  }
  const digits = hex.length === 3 ? [...hex].map((digit) => `${digit}${digit}`).join("") : hex;
  return Object.freeze([
    Number.parseInt(digits.slice(0, 2), 16) / 255,
    Number.parseInt(digits.slice(2, 4), 16) / 255,
    Number.parseInt(digits.slice(4, 6), 16) / 255,
  ]);
};

const createArea = (
  category: LandUseCategory,
  treesAllowed: boolean,
  points: readonly MapPoint[],
  holes: readonly (readonly MapPoint[])[] = [],
): OpenStreetMapArea => {
  const bounds = points.reduce((result, point) => ({
    minX: Math.min(result.minX, point.x),
    maxX: Math.max(result.maxX, point.x),
    minZ: Math.min(result.minZ, point.z),
    maxZ: Math.max(result.maxZ, point.z),
  }), {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  });
  return Object.freeze({ category, treesAllowed, points, holes, bounds: Object.freeze(bounds) });
};

const createRoad = (
  points: readonly MapPoint[],
  highway: string,
  surface: string | null,
): OpenStreetMapRoad => {
  const bounds = points.reduce((result, point) => ({
    minX: Math.min(result.minX, point.x),
    maxX: Math.max(result.maxX, point.x),
    minZ: Math.min(result.minZ, point.z),
    maxZ: Math.max(result.maxZ, point.z),
  }), {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  });
  return Object.freeze({
    points,
    highway,
    surface,
    bounds: Object.freeze(bounds),
  });
};

const parseElements = (elements: readonly RawElement[], geometry: TrackMeshData): OpenStreetMapFeatures => {
  const areas: OpenStreetMapArea[] = [];
  const buildings: OpenStreetMapBuilding[] = [];
  const roads: OpenStreetMapRoad[] = [];
  const seenElements = new Set<string>();
  const countryRelation = elements.find((element) =>
    element.type === "relation" &&
    element.tags?.boundary === "administrative" &&
    element.tags.admin_level === "2",
  );

  elements.forEach((element) => {
    if (element.type !== "way" && element.type !== "relation") {
      return;
    }
    const identity = `${element.type}/${element.id}`;
    if (seenElements.has(identity)) {
      return;
    }
    seenElements.add(identity);
    const tags = element.tags ?? {};
    const category = getLandUseCategory(tags);
    const isBuilding = (tags.building !== undefined && tags.building !== "no") || tags["building:part"] !== undefined;
    if (element.type === "way" && tags.highway !== undefined && (element.geometry?.length ?? 0) >= 2) {
      roads.push(createRoad(
        Object.freeze(element.geometry?.map((point) => toScenePoint(point, geometry)) ?? []),
        tags.highway,
        tags.surface ?? tags["surface:middle"] ?? null,
      ));
    }
    const polygons = getElementPolygons(element);
    if (category !== null && !isBuilding) {
      polygons.forEach(({ outer, holes }) => {
        areas.push(createArea(
          category,
          allowsTreeScenery(tags),
          Object.freeze(outer.map((point) => toScenePoint(point, geometry))),
          Object.freeze(holes.map((hole) => Object.freeze(hole.map((point) => toScenePoint(point, geometry))))),
        ));
      });
    }
    if (isBuilding) {
      polygons.forEach(({ outer, holes }) => {
        buildings.push(Object.freeze({
          points: Object.freeze(outer.map((point) => toScenePoint(point, geometry))),
          holes: Object.freeze(holes.map((hole) => Object.freeze(hole.map((point) => toScenePoint(point, geometry))))),
          heightMeters: getHeightMeters(tags),
          wallColor: parseColor(tags["building:colour"] ?? tags["building:color"] ?? tags["building:facade:colour"] ?? tags["building:facade:color"], defaultWallColor),
          roofColor: parseColor(tags["roof:colour"] ?? tags["roof:color"], defaultRoofColor),
        }));
      });
    }
  });

  const countryCode = countryRelation?.tags?.["ISO3166-1:alpha2"] ?? countryRelation?.tags?.["ISO3166-1"];
  const taggedDrivingSide = countryRelation?.tags?.driving_side;
  const normalizedCountryCode = countryCode?.split(";")[0].trim().toUpperCase();
  const drivingSide = taggedDrivingSide === "left" || taggedDrivingSide === "right"
    ? taggedDrivingSide
    : normalizedCountryCode === undefined
      ? null
      : leftDrivingCountryCodes.has(normalizedCountryCode) ? "left" : "right";

  return Object.freeze({
    areas: Object.freeze(areas),
    buildings: Object.freeze(buildings),
    roads: Object.freeze(roads),
    drivingSide,
  });
};

export const parseOpenStreetMapFeatures = (value: unknown, geometry: TrackMeshData): OpenStreetMapFeatures => {
  if (value === null || typeof value !== "object" || !Array.isArray((value as { elements?: unknown }).elements)) {
    throw new Error("OpenStreetMap returned an invalid feature response.");
  }
  return parseElements((value as { elements: readonly RawElement[] }).elements, geometry);
};

export const loadOpenStreetMapFeatures = async (
  geometry: TrackMeshData,
  signal?: AbortSignal,
): Promise<OpenStreetMapFeatures> => {
  const responses = await Promise.allSettled(getOpenStreetMapBounds(geometry).map(async (bounds) => {
    const requestController = new AbortController();
    const abortRequest = (): void => requestController.abort();
    if (signal?.aborted) {
      abortRequest();
    } else {
      signal?.addEventListener("abort", abortRequest, { once: true });
    }
    const timeout = setTimeout(abortRequest, requestTimeoutMilliseconds);
    const body = new URLSearchParams({ data: createOpenStreetMapQuery(bounds, {
      lat: geometry.projection.centerLatitude,
      lon: geometry.projection.centerLongitude,
    }) });
    try {
      const response = await fetch(overpassEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" },
        body,
        signal: requestController.signal,
      });
      if (!response.ok) {
        throw new Error(`OpenStreetMap feature request failed (${response.status}).`);
      }
      return await response.json();
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortRequest);
    }
  }));
  const successfulResponses = responses.filter((response): response is PromiseFulfilledResult<unknown> => response.status === "fulfilled");
  if (successfulResponses.length === 0) {
    const failedResponse = responses.find((response): response is PromiseRejectedResult => response.status === "rejected");
    throw failedResponse?.reason ?? new Error("OpenStreetMap feature requests failed.");
  }
  const elements = successfulResponses.flatMap(({ value: response }) => {
    if (response === null || typeof response !== "object" || !Array.isArray((response as { elements?: unknown }).elements)) {
      throw new Error("OpenStreetMap returned an invalid feature response.");
    }
    return (response as { elements: RawElement[] }).elements;
  });
  return parseElements(elements, geometry);
};

const isPointInPolygon = (x: number, z: number, points: readonly MapPoint[]): boolean => {
  let inside = false;
  for (let index = 0, previousIndex = points.length - 1; index < points.length; previousIndex = index, index += 1) {
    const current = points[index];
    const previous = points[previousIndex];
    const crosses = (current.z > z) !== (previous.z > z) &&
      x < ((previous.x - current.x) * (z - current.z)) / (previous.z - current.z) + current.x;
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
};

const isPointInArea = (x: number, z: number, area: OpenStreetMapArea): boolean =>
  isPointInPolygon(x, z, area.points) && !(area.holes ?? []).some((hole) => isPointInPolygon(x, z, hole));

export const getLandUseCategoryAt = (
  x: number,
  z: number,
  areas: readonly OpenStreetMapArea[],
): LandUseCategory | null => {
  let selectedCategory: LandUseCategory | null = null;
  let selectedPriority = Number.NEGATIVE_INFINITY;
  areas.forEach((area) => {
    const style = landUseStyles[area.category];
    if (
      style.priority > selectedPriority &&
      x >= area.bounds.minX && x <= area.bounds.maxX &&
      z >= area.bounds.minZ && z <= area.bounds.maxZ &&
      isPointInArea(x, z, area)
    ) {
      selectedCategory = area.category;
      selectedPriority = style.priority;
    }
  });
  return selectedCategory;
};

export const getLandUseColorAt = (
  x: number,
  z: number,
  areas: readonly OpenStreetMapArea[],
): MapColor | null => {
  const category = getLandUseCategoryAt(x, z, areas);
  return category === null ? null : landUseStyles[category].color;
};

export const canPlaceProceduralTreeAt = (x: number, z: number, areas: readonly OpenStreetMapArea[]): boolean => {
  let selectedArea: OpenStreetMapArea | null = null;
  let selectedPriority = Number.NEGATIVE_INFINITY;
  for (const area of areas) {
    const priority = landUseStyles[area.category].priority;
    if (
      priority > selectedPriority &&
      x >= area.bounds.minX && x <= area.bounds.maxX &&
      z >= area.bounds.minZ && z <= area.bounds.maxZ &&
      isPointInArea(x, z, area)
    ) {
      selectedArea = area;
      selectedPriority = priority;
    }
  }
  return selectedArea === null || selectedArea.treesAllowed;
};

export type LandUseSpatialIndex = Readonly<{
  getCategoryAt: (x: number, z: number) => LandUseCategory | null;
  getColorAt: (x: number, z: number) => MapColor | null;
  canPlaceTreeAt: (x: number, z: number) => boolean;
  canPlaceGrassAt: (x: number, z: number) => boolean;
}>;

type IndexedArea = Readonly<{
  index: number;
  area: OpenStreetMapArea;
  centerX: number;
  centerZ: number;
}>;
type AreaIndexBounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number; maximumPriority: number }>;
type AreaIndexLeaf = Readonly<AreaIndexBounds & { areas: readonly IndexedArea[] }>;
type AreaIndexBranch = Readonly<AreaIndexBounds & { left: AreaIndexNode; right: AreaIndexNode }>;
type AreaIndexNode = AreaIndexLeaf | AreaIndexBranch;
type SelectedArea = Readonly<{ area: OpenStreetMapArea; index: number; priority: number }>;

const areaLeafSize = 8;

const getAreaIndexBounds = (areas: readonly IndexedArea[]): AreaIndexBounds => areas.reduce(
  (bounds, { area }) => ({
    minX: Math.min(bounds.minX, area.bounds.minX),
    maxX: Math.max(bounds.maxX, area.bounds.maxX),
    minZ: Math.min(bounds.minZ, area.bounds.minZ),
    maxZ: Math.max(bounds.maxZ, area.bounds.maxZ),
    maximumPriority: Math.max(bounds.maximumPriority, landUseStyles[area.category].priority),
  }),
  {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
    maximumPriority: Number.NEGATIVE_INFINITY,
  },
);

const buildAreaIndex = (areas: readonly IndexedArea[]): AreaIndexNode => {
  const bounds = getAreaIndexBounds(areas);
  if (areas.length <= areaLeafSize) {
    return Object.freeze({ ...bounds, areas: Object.freeze([...areas]) });
  }

  const splitOnX = bounds.maxX - bounds.minX >= bounds.maxZ - bounds.minZ;
  const orderedAreas = [...areas].sort((left, right) => {
    const difference = splitOnX ? left.centerX - right.centerX : left.centerZ - right.centerZ;
    return difference || left.index - right.index;
  });
  const middle = Math.floor(orderedAreas.length / 2);

  return Object.freeze({
    ...bounds,
    left: buildAreaIndex(orderedAreas.slice(0, middle)),
    right: buildAreaIndex(orderedAreas.slice(middle)),
  });
};

const isInsideBounds = (
  x: number,
  z: number,
  bounds: Pick<AreaIndexBounds, "minX" | "maxX" | "minZ" | "maxZ">,
): boolean =>
  x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;

export const createLandUseSpatialIndex = (
  areas: readonly OpenStreetMapArea[],
  buildings: readonly OpenStreetMapBuilding[] = [],
): LandUseSpatialIndex => {
  const indexedAreas = areas.map((area, index): IndexedArea => Object.freeze({
    index,
    area,
    centerX: (area.bounds.minX + area.bounds.maxX) / 2,
    centerZ: (area.bounds.minZ + area.bounds.maxZ) / 2,
  }));
  const root = indexedAreas.length === 0 ? null : buildAreaIndex(indexedAreas);
  const buildingAreas = buildings.flatMap((building, index): readonly IndexedArea[] => {
    if (building.points.length < 3 || building.points.some(({ x, z }) => !Number.isFinite(x) || !Number.isFinite(z))) {
      return [];
    }
    const bounds = building.points.reduce((result, point) => ({
      minX: Math.min(result.minX, point.x),
      maxX: Math.max(result.maxX, point.x),
      minZ: Math.min(result.minZ, point.z),
      maxZ: Math.max(result.maxZ, point.z),
    }), {
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minZ: Number.POSITIVE_INFINITY,
      maxZ: Number.NEGATIVE_INFINITY,
    });
    const area: OpenStreetMapArea = Object.freeze({
      category: "industrial",
      treesAllowed: false,
      points: building.points,
      holes: building.holes,
      bounds: Object.freeze(bounds),
    });
    return [Object.freeze({
      index,
      area,
      centerX: (bounds.minX + bounds.maxX) / 2,
      centerZ: (bounds.minZ + bounds.maxZ) / 2,
    })];
  });
  const buildingRoot = buildingAreas.length === 0 ? null : buildAreaIndex(buildingAreas);

  const getSelectedAreaAt = (x: number, z: number, areaRoot = root): SelectedArea | null => {
    if (areaRoot === null || !Number.isFinite(x) || !Number.isFinite(z)) {
      return null;
    }

    let selected: SelectedArea | null = null;
    const visit = (node: AreaIndexNode): void => {
      if (
        !isInsideBounds(x, z, node) ||
        (selected !== null && node.maximumPriority < selected.priority)
      ) {
        return;
      }

      if ("areas" in node) {
        for (const { area, index } of node.areas) {
          const priority = landUseStyles[area.category].priority;
          if (
            priority > (selected?.priority ?? Number.NEGATIVE_INFINITY) ||
            (priority === selected?.priority && index < (selected?.index ?? Number.POSITIVE_INFINITY))
          ) {
            if (isInsideBounds(x, z, area.bounds) && isPointInArea(x, z, area)) {
              selected = { area, index, priority };
            }
          }
        }
        return;
      }

      const first = node.left.maximumPriority >= node.right.maximumPriority ? node.left : node.right;
      const second = first === node.left ? node.right : node.left;
      visit(first);
      visit(second);
    };

    visit(areaRoot);
    return selected;
  };

  return Object.freeze({
    getCategoryAt: (x, z) => getSelectedAreaAt(x, z)?.area.category ?? null,
    getColorAt: (x, z) => {
      const category = getSelectedAreaAt(x, z)?.area.category;
      return category === undefined ? null : landUseStyles[category].color;
    },
    canPlaceTreeAt: (x, z) =>
      (getSelectedAreaAt(x, z)?.area.treesAllowed ?? true) && getSelectedAreaAt(x, z, buildingRoot) === null,
    canPlaceGrassAt: (x, z) => {
      const category = getSelectedAreaAt(x, z)?.area.category;
      return category !== "water" && category !== "residential" && category !== "industrial" &&
        getSelectedAreaAt(x, z, buildingRoot) === null;
    },
  });
};