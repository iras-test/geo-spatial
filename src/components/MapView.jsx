import React, {
  useEffect,
  useRef,
  useState,
  createContext,
  useContext,
} from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

const MapContext = createContext(null);

// React cleans up a parent before its children, so MapView's map.remove()
// runs before child components' cleanups. After that the map has no style
// and no controls; children must check this before touching it.
export const isMapRemoved = (map) => !map || map._removed || !map.style;

// Non-throwing variant for components that can also receive `map` as a prop.
export const useOptionalMap = () => useContext(MapContext);

export const useMap = () => {
  const ctx = useContext(MapContext);
  if (!ctx) {
    throw new Error("useMap must be used inside <MapView>");
  }
  return ctx;
};

export const MapView = ({
  center = [32.58, 0.35],
  zoom = 12,
  mapStyle = "https://tiles.openfreemap.org/styles/liberty",
  height = "500px",
  onLoad,
  children,
}) => {
  const containerRef = useRef(null);
  const [map, setMap] = useState(null);

  useEffect(() => {
    const instance = new maplibregl.Map({
      container: containerRef.current,
      style: mapStyle,
      center,
      zoom,
    });

    instance.on("load", () => {
      setMap(instance);
      if (onLoad) onLoad(instance);
    });

    return () => {
      instance.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={containerRef} style={{ width: "100%", height }}>
      {map && <MapContext.Provider value={map}>{children}</MapContext.Provider>}
    </div>
  );
};
