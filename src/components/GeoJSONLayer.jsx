import { useEffect, useRef } from "react";
import { useMap, isMapRemoved } from "./MapView.jsx";

export const GeoJSONLayer = ({
  id,
  name,
  data,
  type = "fill",
  paint = {},
  layout = {},
  // Called instead of throwing if the source or layer can't be added.
  onError,
}) => {
  const map = useMap();
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!map || !data) return undefined;

    const removeAll = () => {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    };

    try {
      // Clear anything left by an earlier run that failed part-way.
      removeAll();
      map.addSource(id, { type: "geojson", data });
      map.addLayer({
        id,
        type,
        source: id,
        paint,
        layout,
        metadata: { "geo-map:name": name || id },
      });
    } catch (err) {
      if (onErrorRef.current) onErrorRef.current(err);
      else console.error(`GeoJSONLayer ${id}:`, err);
    }

    return () => {
      if (isMapRemoved(map)) return;
      try {
        removeAll();
      } catch (err) {
        console.warn(`GeoJSONLayer ${id}: cleanup failed`, err);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id, data]);

  return null;
};
