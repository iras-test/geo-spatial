import { useEffect, useMemo, useRef, useState } from "react";
import { useOptionalMap, isMapRemoved } from "./MapView.jsx";
import "./LayerSwitcher.css";

const OVERLAYS = "Overlays";
const BASE = "Base";
const DEFAULT_EXCLUDE = /^gl-draw/;

const prettify = (str) => {
  const text = String(str).replace(/[_-]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const isVisible = (layer) => (layer.layout?.visibility ?? "visible") !== "none";

// Overlays are layers added through GeoJSONLayer; everything else comes from
// the basemap style and is grouped by its vector `source-layer`.
const groupOf = (layer) => {
  if (layer.metadata?.["geo-map:name"]) return OVERLAYS;
  if (layer["source-layer"]) return prettify(layer["source-layer"]);
  return BASE;
};

const readLayers = (style, exclude) =>
  style.layers
    .filter((layer) => !exclude.test(layer.id))
    .map((layer) => ({
      id: layer.id,
      label: layer.metadata?.["geo-map:name"] || prettify(layer.id),
      type: layer.type,
      group: groupOf(layer),
      visible: isVisible(layer),
    }));

const GroupCheckbox = ({ checked, indeterminate, onChange }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input ref={ref} type="checkbox" checked={checked} onChange={onChange} />
  );
};

export const LayerSwitcher = ({
  map: mapProp,
  title = "Layers",
  exclude = DEFAULT_EXCLUDE,
  // true: leave layers as the style defines them. false: start every layer
  // hidden. Array of layer ids / group names: start only those visible.
  defaultVisible = true,
  className = "",
}) => {
  const contextMap = useOptionalMap();
  const map = mapProp || contextMap;
  const [layers, setLayers] = useState([]);
  const [expanded, setExpanded] = useState({ [OVERLAYS]: true });
  const [query, setQuery] = useState("");
  // Layer ids already given their default visibility, per map instance, so
  // user toggles are never overridden and late-added layers still get it.
  const seenRef = useRef({ map: null, ids: new Set() });

  useEffect(() => {
    if (!map) return undefined;
    if (seenRef.current.map !== map) {
      seenRef.current = { map, ids: new Set() };
    }
    const seen = seenRef.current.ids;
    const keep = Array.isArray(defaultVisible) ? new Set(defaultVisible) : null;

    const applyDefaults = (style) => {
      const fresh = style.layers.filter(
        (layer) => !seen.has(layer.id) && !exclude.test(layer.id),
      );
      // Layers that declare their own starting state (e.g. FeatureLayer
      // uploads) keep it.
      const undeclared = fresh.filter(
        (layer) => !layer.metadata?.["geo-map:initialVisibility"],
      );
      fresh.forEach((layer) => seen.add(layer.id));
      if (defaultVisible === true) return false;

      const toHide = undeclared.filter(
        (layer) => !keep || !(keep.has(layer.id) || keep.has(groupOf(layer))),
      );
      toHide.forEach((layer) =>
        map.setLayoutProperty(layer.id, "visibility", "none"),
      );
      return toHide.length > 0;
    };

    // `styledata` fires after layers are added/removed or their layout changes,
    // so the list stays in sync with GeoJSONLayer and any external changes.
    const sync = () => {
      if (isMapRemoved(map)) return;
      let style = map.getStyle();
      if (!style) return;
      if (applyDefaults(style)) style = map.getStyle();
      setLayers(readLayers(style, exclude));
    };
    // A parent may still hold a map that MapView has since removed (e.g.
    // after a remount); show nothing until it passes in the new one.
    const clear = () => setLayers([]);
    if (isMapRemoved(map)) {
      clear();
      return undefined;
    }
    sync();
    map.on("styledata", sync);
    map.on("remove", clear);
    return () => {
      map.off("styledata", sync);
      map.off("remove", clear);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, exclude, JSON.stringify(defaultVisible)]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byGroup = new Map();
    // Style order is bottom-to-top; show the topmost layers first.
    [...layers].reverse().forEach((layer) => {
      if (q && !`${layer.label} ${layer.group}`.toLowerCase().includes(q)) {
        return;
      }
      if (!byGroup.has(layer.group)) byGroup.set(layer.group, []);
      byGroup.get(layer.group).push(layer);
    });
    return [...byGroup.entries()].sort(([a], [b]) => {
      if (a === OVERLAYS) return -1;
      if (b === OVERLAYS) return 1;
      return a.localeCompare(b);
    });
  }, [layers, query]);

  const setVisibility = (ids, visible) => {
    if (isMapRemoved(map)) return;
    ids.forEach((id) => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
      }
    });
  };

  // Bulk actions apply to whatever is listed, so they respect the filter.
  const listed = groups.flatMap(([, items]) => items);
  const listedVisible = listed.filter((l) => l.visible).length;

  const toggleExpanded = (group) =>
    setExpanded((prev) => ({ ...prev, [group]: !prev[group] }));

  if (!map) return null;

  return (
    <div className={`geo-map-layers ${className}`}>
      <div className="geo-map-layers__header">
        <span className="geo-map-layers__title">{title}</span>
        <span className="geo-map-layers__count">{layers.length}</span>
      </div>
      <input
        className="geo-map-layers__search"
        type="search"
        placeholder="Filter layers…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="geo-map-layers__actions">
        <button
          type="button"
          className="geo-map-layers__action"
          disabled={listedVisible === listed.length}
          onClick={() =>
            setVisibility(
              listed.map((l) => l.id),
              true,
            )
          }
        >
          Show all
        </button>
        <button
          type="button"
          className="geo-map-layers__action"
          disabled={listedVisible === 0}
          onClick={() =>
            setVisibility(
              listed.map((l) => l.id),
              false,
            )
          }
        >
          Hide all
        </button>
        <span className="geo-map-layers__count">
          {listedVisible}/{listed.length} visible
        </span>
      </div>
      <div className="geo-map-layers__list">
        {groups.map(([group, items]) => {
          const visibleCount = items.filter((l) => l.visible).length;
          const allVisible = visibleCount === items.length;
          const isOpen = query ? true : !!expanded[group];
          return (
            <div className="geo-map-layers__group" key={group}>
              <div className="geo-map-layers__group-row">
                <GroupCheckbox
                  checked={allVisible}
                  indeterminate={visibleCount > 0 && !allVisible}
                  onChange={() =>
                    setVisibility(
                      items.map((l) => l.id),
                      !allVisible,
                    )
                  }
                />
                <button
                  type="button"
                  className="geo-map-layers__group-toggle"
                  aria-expanded={isOpen}
                  onClick={() => toggleExpanded(group)}
                >
                  <span className="geo-map-layers__chevron">
                    {isOpen ? "▾" : "▸"}
                  </span>
                  <span className="geo-map-layers__group-name">{group}</span>
                  <span className="geo-map-layers__count">
                    {visibleCount}/{items.length}
                  </span>
                </button>
              </div>
              {isOpen && (
                <ul className="geo-map-layers__items">
                  {items.map((layer) => (
                    <li key={layer.id}>
                      <label className="geo-map-layers__item">
                        <input
                          type="checkbox"
                          checked={layer.visible}
                          onChange={() =>
                            setVisibility([layer.id], !layer.visible)
                          }
                        />
                        <span className="geo-map-layers__label">
                          {layer.label}
                        </span>
                        <span className="geo-map-layers__type">
                          {layer.type}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {groups.length === 0 && (
          <div className="geo-map-layers__empty">No layers match.</div>
        )}
      </div>
    </div>
  );
};
