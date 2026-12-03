import type { Track } from "./gpx";

const pad = (value: number): string => String(value).padStart(2, "0");

export const createTimestampedGpxFilename = (sourceFileName: string, date: Date): string => {
  if (!Number.isFinite(date.getTime())) {
    throw new Error("A valid date is required to name the exported GPX file.");
  }

  const sourceBaseName = sourceFileName
    .replace(/\\/g, "/")
    .split("/")
    .at(-1)
    ?.replace(/\.gpx$/i, "")
    .replace(/[<>:"|?*\u0000-\u001f]/g, "-")
    .trim();
  const baseName = sourceBaseName === undefined || sourceBaseName === "" ? "route" : sourceBaseName;
  const timestamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

  return `${baseName}-${timestamp}.gpx`;
};

const escapeXml = (value: string): string => value.replace(/[<>&"']/g, (character) => {
  switch (character) {
    case "<": return "&lt;";
    case ">": return "&gt;";
    case "&": return "&amp;";
    case '"': return "&quot;";
    case "'": return "&apos;";
    default: return character;
  }
});

const formatDecimal = (value: number, precision: number): string => {
  if (!Number.isFinite(value)) {
    throw new Error("The route contains a non-finite value and cannot be exported as GPX.");
  }
  const fixed = (Object.is(value, -0) ? 0 : value).toFixed(precision);
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
};

export const serializeGpx = (track: Track): string => {
  const points = track.points.map((point) => [
    `      <trkpt lat="${formatDecimal(point.latitude, 8)}" lon="${formatDecimal(point.longitude, 8)}">`,
    ...(point.elevationMeters === null ? [] : [`        <ele>${formatDecimal(point.elevationMeters, 3)}</ele>`]),
    "      </trkpt>",
  ].join("\n"));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="GPX Simply Magic" xmlns="http://www.topografix.com/GPX/1/1">',
    "  <trk>",
    `    <name>${escapeXml(track.name)}</name>`,
    "    <trkseg>",
    ...points,
    "    </trkseg>",
    "  </trk>",
    "</gpx>",
    "",
  ].join("\n");
};