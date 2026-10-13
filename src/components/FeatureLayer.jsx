import { useEffect, useRef } from "react";
import { useMap, isMapRemoved } from "./MapView.jsx";
import { getBounds, isValidBounds } from "../utils/bbox.js";

// MapLibre 4 reports Multi* types separately, so match both forms.
const isType = (...types) => [
  "in",
  ["geometry-type"],
  ["literal", types.flatMap((t) => [t, `Multi${t}`])],
];

const GEOMETRY_LAYERS = [
  {
    suffix: "fill",
    label: "areas",
    type: "fill",
    filter: isType("Polygon"),
    paint: (color) => ({ "fill-color": color, "fill-opacity": 0.35 }),
  },
  {
    suffix: "line",
    label: "lines",
    type: "line",
    filter: isType("Polygon", "LineString"),
    paint: (color) => ({ "line-color": color, "line-width": 2 }),
  },
  {
    suffix: "point",
    label: "points",
    type: "circle",
    filter: isType("Point"),
    paint: (color) => ({
      "circle-color": color,
      "circle-radius": 5,
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 1.5,
    }),
  },
];

/**
 * Renders GeoJSON of any geometry type (points, lines, polygons, or a mix)
 * with one source and a fill/line/circle layer each. Handy for user uploads
 * where the geometry type isn't known up front.
 */
export const FeatureLayer = ({
  id,
  name,
  data,
  color = "#e4572e",
  fitBounds = false,
  visible = true,
  // Called once MapLibre has loaded the data: ({ id, name, featureCount, bounds })
  onAdd,
  // Called if the source or its layers could not be added: (error)
  onError,
}) => {
  const map = useMap();
  const callbacks = useRef({ onAdd, onError });
  callbacks.current = { onAdd, onError };

  useEffect(() => {
    if (!map || !data) return undefined;

    const layerIds = GEOMETRY_LAYERS.map((def) => `${id}-${def.suffix}`);
    const bounds = getBounds(data);
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      callbacks.current.onError?.(error);
    };

    // A geojson source is parsed in a worker; it only counts as on the map
    // once that finishes without a source error.
    const handleSourceData = (e) => {
      if (settled || e.sourceId !== id || !e.isSourceLoaded) return;
      settled = true;
      callbacks.current.onAdd?.({
        id,
        name,
        featureCount: data.features?.length ?? 0,
        bounds,
      });
    };
    const handleError = (e) => {
      if (e.sourceId === id || layerIds.includes(e.layerId)) {
        fail(e.error || new Error(`Could not load layer ${id}`));
      }
    };

    const removeAll = () => {
      layerIds.forEach((layerId) => {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
      });
      if (map.getSource(id)) map.removeSource(id);
    };

    map.on("sourcedata", handleSourceData);
    map.on("error", handleError);

    try {
      // Clear anything left by an earlier run that failed part-way.
      removeAll();
      map.addSource(id, { type: "geojson", data });
      GEOMETRY_LAYERS.forEach((def, i) => {
        map.addLayer({
          id: layerIds[i],
          type: def.type,
          source: id,
          filter: def.filter,
          paint: def.paint(color),
          layout: { visibility: visible ? "visible" : "none" },
          metadata: {
            "geo-map:name": `${name || id} (${def.label})`,
            // Lets LayerSwitcher's defaultVisible leave this layer as given.
            "geo-map:initialVisibility": visible ? "visible" : "none",
          },
        });
      });
      // Style validation reports problems as events rather than throwing.
      const missing = layerIds.filter((layerId) => !map.getLayer(layerId));
      if (missing.length) {
        fail(new Error(`Layers not added: ${missing.join(", ")}`));
      }
      if (fitBounds && isValidBounds(bounds)) {
        map.fitBounds(bounds, { padding: 40, maxZoom: 17 });
      }
    } catch (err) {
      fail(err);
    }

    return () => {
      map.off("sourcedata", handleSourceData);
      map.off("error", handleError);
      if (isMapRemoved(map)) return;
      try {
        removeAll();
      } catch (err) {
        console.warn(`FeatureLayer ${id}: cleanup failed`, err);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id, data]);

  return null;
};
