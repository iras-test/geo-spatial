import { useRef, useState } from "react";
import { parseGeoFiles } from "../utils/geofiles.js";
import "./GeoFileUpload.css";

// Dropped folders arrive as FileSystemEntry trees; flatten them into Files
// named by their path inside the drop, so parts are grouped per folder.
const readEntry = async (entry, prefix = "") => {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) =>
      entry.file(resolve, reject),
    );
    return [new File([file], `${prefix}${file.name}`, { type: file.type })];
  }
  if (!entry.isDirectory) return [];

  const reader = entry.createReader();
  const children = [];
  // readEntries returns results in batches until it yields an empty one.
  for (;;) {
    const batch = await new Promise((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!batch.length) break;
    children.push(...batch);
  }
  const nested = await Promise.all(
    children.map((child) => readEntry(child, `${prefix}${entry.name}/`)),
  );
  return nested.flat();
};

const filesFromDrop = async (dataTransfer) => {
  const entries = Array.from(dataTransfer.items || [])
    .map((item) => item.webkitGetAsEntry?.())
    .filter(Boolean);
  if (!entries.length) return Array.from(dataTransfer.files);
  return (await Promise.all(entries.map((entry) => readEntry(entry)))).flat();
};

/**
 * File picker + drop zone for GIS files: shapefiles (select all parts
 * together), .zip/.kmz/.ipk and ArcGIS .lpk/.mpk packages, KML/GPX (.kml, .gpx, .xml) and GeoJSON.
 *
 * Calls `onLoad(layers, messages)` with WGS84 GeoJSON for each layer read,
 * where `layers` is `[{ name, data, source }]`. Read results are listed in the
 * box; whether a layer made it onto the map is reported by FeatureLayer's
 * `onAdd` / `onError`.
 */
export const GeoFileUpload = ({
  onLoad,
  label = "Upload files",
  folderLabel = "Upload folder",
  // No filter by default: macOS file pickers can grey out extensions the OS
  // doesn't know (e.g. .shp). Unsupported files are reported after reading.
  // Pass GEOFILE_ACCEPT to restrict the picker.
  accept,
  className = "",
}) => {
  const inputRef = useRef(null);
  const folderRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [messages, setMessages] = useState([]);

  const handleFiles = async (files) => {
    if (!files || !files.length) {
      setBusy(false);
      setMessages([{ type: "warning", text: "No files found to upload." }]);
      return;
    }
    setBusy(true);
    setMessages([]);
    try {
      const { layers, messages: result } = await parseGeoFiles(files);
      setMessages(result);
      if (layers.length && onLoad) onLoad(layers, result);
    } catch (err) {
      setMessages([{ type: "error", text: `Upload failed: ${err.message}` }]);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
      if (folderRef.current) folderRef.current.value = "";
    }
  };

  return (
    <div
      className={`geo-map-upload ${dragging ? "is-dragging" : ""} ${className}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDragging(false);
        // Items must be read synchronously within the drop event.
        const pending = filesFromDrop(e.dataTransfer);
        setBusy(true);
        try {
          handleFiles(await pending);
        } catch (err) {
          setBusy(false);
          setMessages([{ type: "error", text: `Drop failed: ${err.message}` }]);
        }
      }}
    >
      <div className="geo-map-upload__buttons">
        <button
          type="button"
          className="geo-map-upload__button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? "Reading…" : label}
        </button>
        <button
          type="button"
          className="geo-map-upload__button geo-map-upload__button--secondary"
          disabled={busy}
          onClick={() => folderRef.current?.click()}
        >
          {folderLabel}
        </button>
      </div>
      <div className="geo-map-upload__hint">
        Shapefile (select .shp, .dbf, .prj… together), ArcGIS .lpk/.mpk, .zip,
        .kmz, .ipk, .kml, .gpx, .xml or .geojson — or a whole data folder. You
        can also drop files or folders here.
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={accept}
        hidden
        onChange={(e) => handleFiles(e.target.files)}
      />
      <input
        ref={folderRef}
        type="file"
        // Folder picker; files keep their path in webkitRelativePath.
        webkitdirectory=""
        directory=""
        multiple
        hidden
        onChange={(e) => handleFiles(e.target.files)}
      />
      {messages.length > 0 && (
        <ul className="geo-map-upload__messages">
          {messages.map((msg, i) => (
            <li
              key={i}
              className={`geo-map-upload__message geo-map-upload__message--${msg.type}`}
            >
              {msg.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// Original name, kept so existing imports keep working.
export const ShapefileUpload = GeoFileUpload;
