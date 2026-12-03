import { describe, expect, it } from "vitest";
import { createQuadraticElevationBSpline } from "../src/elevationSpline";

describe("quadratic elevation B-spline approximation", () => {
  it("preserves endpoints and smooths a sharp gradient transition", () => {
    const elevationAt = createQuadraticElevationBSpline([0, 10, 20], [0, 10, 10]);

    expect(elevationAt(0)).toBe(0);
    expect(elevationAt(20)).toBe(10);
    expect(elevationAt(10)).toBeLessThan(10);
    expect(elevationAt(5)).toBeGreaterThan(elevationAt(0));
    expect(elevationAt(15)).toBeGreaterThan(elevationAt(10));
    expect(elevationAt(9.99)).toBeCloseTo(elevationAt(10.01), 1);
  });

  it("reproduces a linear elevation trend and bounds the approximation by its control heights", () => {
    const linearElevationAt = createQuadraticElevationBSpline([0, 10, 20, 30], [5, 15, 25, 35]);
    expect(linearElevationAt(7.5)).toBeCloseTo(12.5, 6);
    expect(linearElevationAt(22.5)).toBeCloseTo(27.5, 6);

    const elevationAt = createQuadraticElevationBSpline([0, 5, 10, 15, 20], [10, 10, 50, 10, 10]);
    const samples = Array.from({ length: 21 }, (_value, index) => elevationAt(index));
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...samples)).toBeLessThan(50);
  });

  it("keeps gradient continuous across quadratic spline knots", () => {
    const elevationAt = createQuadraticElevationBSpline([0, 20, 40, 60], [0, 20, 5, 30]);
    const knotDistance = 20;
    const step = 0.001;
    const leftGradient = (elevationAt(knotDistance) - elevationAt(knotDistance - step)) / step;
    const rightGradient = (elevationAt(knotDistance + step) - elevationAt(knotDistance)) / step;

    expect(leftGradient).toBeCloseTo(rightGradient, 2);
  });

  it("validates malformed input samples", () => {
    expect(() => createQuadraticElevationBSpline([], [])).toThrow(RangeError);
    expect(() => createQuadraticElevationBSpline([0, 1], [0])).toThrow(RangeError);
    expect(() => createQuadraticElevationBSpline([1, 0], [0, 1])).toThrow(RangeError);
  });
});