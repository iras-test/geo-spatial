// [[minLng, minLat], [maxLng, maxLat]] of a GeoJSON object, or null if empty.
export const getBounds = (geojson) => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visit = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number" || coords[0] === null) {
      const [x, y] = coords;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      return;
    }
    coords.forEach(visit);
  };

  const visitGeometry = (geometry) => {
    if (!geometry) return;
    if (geometry.type === "GeometryCollection") {
      geometry.geometries.forEach(visitGeometry);
    } else {
      visit(geometry.coordinates);
    }
  };

  if (geojson.type === "FeatureCollection") {
    geojson.features.forEach((f) => visitGeometry(f.geometry));
  } else if (geojson.type === "Feature") {
    visitGeometry(geojson.geometry);
  } else {
    visitGeometry(geojson);
  }

  return minX === Infinity ? null : [[minX, minY], [maxX, maxY]];
};

// True for [[w, s], [e, n]] inside longitude/latitude range.
export const isValidBounds = (bounds) =>
  Array.isArray(bounds) &&
  bounds.flat().every(Number.isFinite) &&
  bounds.every(([lng, lat]) => Math.abs(lng) <= 180 && Math.abs(lat) <= 90);
