import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, type TrackPoint } from "../src/gpx";
import { getTrackDistanceAtLocation, getTrackLocationAtDistance } from "../src/rideStartPoint";

const point = (latitude: number, longitude: number): TrackPoint => Object.freeze({
  latitude,
  longitude,
  elevationMeters: 0,
});

describe("geographic Ride start location", () => {
  it("interpolates a location at a route distance", () => {
    const route = [point(51, 0), point(51, 0.002)];
    const segmentLength = getTrackSegmentDistanceMeters(route[0], route[1]);

    const location = getTrackLocationAtDistance(route, segmentLength / 4);

    expect(location?.latitude).toBe(51);
    expect(location?.longitude).toBeCloseTo(0.0005, 6);
  });

  it("interpolates through the short longitude path across the International Date Line", () => {
    const route = [point(0, 179.999), point(0, -179.999)];
    const segmentLength = getTrackSegmentDistanceMeters(route[0], route[1]);

    const location = getTrackLocationAtDistance(route, segmentLength / 2);

    expect(location?.longitude).toBeCloseTo(-180, 6);
  });

  it("maps a location to the nearest point along a changed route segment", () => {
    const route = [point(51, 0), point(51, 0.002)];
    const location = { latitude: 51, longitude: 0.0005 };

    const distance = getTrackDistanceAtLocation(route, location);

    expect(distance).toBeCloseTo(getTrackSegmentDistanceMeters(route[0], point(51, 0.0005)), 4);
  });

  it("uses the short longitude path across the International Date Line", () => {
    const route = [point(0, 179.999), point(0, -179.999)];
    const location = { latitude: 0, longitude: -180 };

    const distance = getTrackDistanceAtLocation(route, location);

    expect(distance).toBeCloseTo(getTrackSegmentDistanceMeters(route[0], point(0, -180)), 4);
  });

  it("uses the previous route distance to disambiguate a loop crossing", () => {
    const route = [point(0, 0), point(0, 0.001), point(0, 0)];
    const routeLength = getTrackSegmentDistanceMeters(route[0], route[1]) * 2;

    const distance = getTrackDistanceAtLocation(route, { latitude: 0, longitude: 0 }, routeLength);

    expect(distance).toBeCloseTo(routeLength, 4);
  });
});