import { useEffect, useRef } from "react";
import MapboxDraw from "@mapbox/mapbox-gl-draw";
import "@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css";
import { useMap, isMapRemoved } from "./MapView.jsx";

// MapboxDraw emits mapbox-gl class names; MapLibre's CSS only styles and
// positions `maplibregl-ctrl*`, so remap them before any control is created.
MapboxDraw.constants.classes.CONTROL_BASE = "maplibregl-ctrl";
MapboxDraw.constants.classes.CONTROL_PREFIX = "maplibregl-ctrl-";
MapboxDraw.constants.classes.CONTROL_GROUP = "maplibregl-ctrl-group";

export const DrawControl = ({
  onCreate,
  onUpdate,
  onDelete,
  position = "top-left",
}) => {
  const map = useMap();
  const drawRef = useRef(null);

  useEffect(() => {
    if (!map) return undefined;

    const draw = new MapboxDraw({
      displayControlsDefault: false,
      controls: { polygon: true, trash: true },
    });
    drawRef.current = draw;
    map.addControl(draw, position);

    const handleCreate = (e) => onCreate && onCreate(e.features[0]);
    const handleUpdate = (e) => onUpdate && onUpdate(e.features[0]);
    const handleDelete = (e) => onDelete && onDelete(e.features);

    map.on("draw.create", handleCreate);
    map.on("draw.update", handleUpdate);
    map.on("draw.delete", handleDelete);

    return () => {
      map.off("draw.create", handleCreate);
      map.off("draw.update", handleUpdate);
      map.off("draw.delete", handleDelete);
      if (!isMapRemoved(map) && map.hasControl(draw)) map.removeControl(draw);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  return null;
};
