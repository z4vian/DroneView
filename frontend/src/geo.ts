// Converts GPS coordinates into a local flat map around "home", in meters.
// Over a few kilometers the Earth is flat enough that this simple
// equirectangular approximation is accurate to well under a meter.

export interface LatLon {
  lat: number;
  lon: number;
}

const M_PER_DEG_LAT = 111_320; // meters per degree of latitude (roughly constant)

export function toLocal(home: LatLon, lat: number, lon: number) {
  const north = (lat - home.lat) * M_PER_DEG_LAT;
  // Lines of longitude get closer together away from the equator
  const east = (lon - home.lon) * M_PER_DEG_LAT * Math.cos((home.lat * Math.PI) / 180);
  return { east, north };
}

// Inverse of toLocal: meters east/north of home back to GPS coordinates
export function fromLocal(home: LatLon, east: number, north: number): LatLon {
  return {
    lat: home.lat + north / M_PER_DEG_LAT,
    lon: home.lon + east / (M_PER_DEG_LAT * Math.cos((home.lat * Math.PI) / 180)),
  };
}

// three.js is Y-up. We map east -> +x, up -> +y, north -> -z
// (so the default camera looking down -z is looking north).
export type Vec3 = [number, number, number];

export function toScene(east: number, north: number, up: number): Vec3 {
  return [east, up, -north];
}
