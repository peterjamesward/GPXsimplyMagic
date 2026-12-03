export const metersPerDegreeLatitude = 111_320;
export const earthRadiusMeters = 6_371_000;
export const earthCircumferenceMeters = 40_075_016.68557849;

export const getMetersPerDegreeLongitude = (latitude: number): number =>
  metersPerDegreeLatitude * Math.max(0.01, Math.abs(Math.cos((latitude * Math.PI) / 180)));

export const normalizeLongitude = (longitude: number): number => ((longitude + 180) % 360 + 360) % 360 - 180;

export const getShortestLongitudeDeltaDegrees = (fromLongitude: number, toLongitude: number): number =>
  ((toLongitude - fromLongitude + 540) % 360) - 180;

export const getGeographicOffsetMeters = (
  origin: Readonly<{ latitude: number; longitude: number }>,
  point: Readonly<{ latitude: number; longitude: number }>,
): Readonly<{ east: number; north: number }> => Object.freeze({
  east: getShortestLongitudeDeltaDegrees(origin.longitude, point.longitude) * getMetersPerDegreeLongitude(origin.latitude),
  north: (point.latitude - origin.latitude) * metersPerDegreeLatitude,
});

export const getGeographicPointFromOffset = (
  origin: Readonly<{ latitude: number; longitude: number }>,
  offset: Readonly<{ east: number; north: number }>,
): Readonly<{ latitude: number; longitude: number }> => Object.freeze({
  latitude: origin.latitude + offset.north / metersPerDegreeLatitude,
  longitude: normalizeLongitude(origin.longitude + offset.east / getMetersPerDegreeLongitude(origin.latitude)),
});