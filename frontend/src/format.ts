// Format a possibly-null number with fixed decimals. "--" means "no data yet".
export function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "--";
  return value.toFixed(digits);
}

// MAVLink GPS fix_type -> words a person understands
export function gpsFixLabel(fix: number | null): string {
  if (fix === null) return "--";
  if (fix <= 1) return "No fix";
  if (fix === 2) return "2D fix";
  if (fix === 3) return "3D fix";
  return "3D fix+"; // 4+ = DGPS / RTK, better than plain 3D
}
