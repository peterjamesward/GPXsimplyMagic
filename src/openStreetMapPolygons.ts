export type GeographicPoint = Readonly<{ lat: number; lon: number }>;
export type GeographicPolygon = Readonly<{
  outer: readonly GeographicPoint[];
  holes: readonly (readonly GeographicPoint[])[];
}>;

type RawMember = Readonly<{ role?: string; geometry?: readonly GeographicPoint[] }>;
export type RawPolygonElement = Readonly<{
  type: string;
  geometry?: readonly GeographicPoint[];
  members?: readonly RawMember[];
}>;

const isSamePoint = (left: GeographicPoint, right: GeographicPoint): boolean =>
  Math.abs(left.lat - right.lat) < 1e-8 && Math.abs(left.lon - right.lon) < 1e-8;

const closeRing = (points: readonly GeographicPoint[]): readonly GeographicPoint[] | null => {
  if (points.length < 3) return null;
  const closed = isSamePoint(points[0], points[points.length - 1]) ? [...points] : [...points, points[0]];
  return closed.length >= 4 ? Object.freeze(closed) : null;
};

const stitchRings = (
  members: readonly RawMember[],
  role: "outer" | "inner",
): readonly (readonly GeographicPoint[])[] => {
  const segments = members
    .filter((member) => member.role === role && (member.geometry?.length ?? 0) >= 2)
    .map((member) => [...(member.geometry ?? [])]);
  const rings: (readonly GeographicPoint[])[] = [];

  while (segments.length > 0) {
    const chain = segments.shift() ?? [];
    let attempts = segments.length + 1;
    while (chain.length > 0 && !isSamePoint(chain[0], chain[chain.length - 1]) && attempts > 0) {
      const end = chain[chain.length - 1];
      const matchIndex = segments.findIndex((segment) =>
        isSamePoint(end, segment[0]) || isSamePoint(end, segment[segment.length - 1]));
      if (matchIndex === -1) break;
      const [match] = segments.splice(matchIndex, 1);
      const ordered = isSamePoint(end, match[0]) ? match : [...match].reverse();
      chain.push(...ordered.slice(1));
      attempts = segments.length + 1;
    }
    const ring = closeRing(chain);
    if (ring !== null) rings.push(ring);
  }

  return Object.freeze(rings);
};

const isPointInRing = (point: GeographicPoint, ring: readonly GeographicPoint[]): boolean => {
  const longitudeNearPoint = (longitude: number): number =>
    longitude + 360 * Math.round((point.lon - longitude) / 360);
  let inside = false;
  for (let index = 0, previousIndex = ring.length - 1; index < ring.length; previousIndex = index, index += 1) {
    const current = ring[index];
    const previous = ring[previousIndex];
    const currentLongitude = longitudeNearPoint(current.lon);
    const previousLongitude = longitudeNearPoint(previous.lon);
    if ((current.lat > point.lat) !== (previous.lat > point.lat) &&
      point.lon < ((previousLongitude - currentLongitude) * (point.lat - current.lat)) /
        (previous.lat - current.lat) + currentLongitude) {
      inside = !inside;
    }
  }
  return inside;
};

export const getElementPolygons = (element: RawPolygonElement): readonly GeographicPolygon[] => {
  if (element.type === "way") {
    const ring = closeRing(element.geometry ?? []);
    return ring === null ? Object.freeze([]) : Object.freeze([Object.freeze({ outer: ring, holes: Object.freeze([]) })]);
  }
  const members = element.members ?? [];
  const innerRings = stitchRings(members, "inner");
  return Object.freeze(stitchRings(members, "outer").map((outer) => Object.freeze({
    outer,
    holes: Object.freeze(innerRings.filter((inner) => isPointInRing(inner[0], outer))),
  })));
};