import shp from "shpjs";
import { unzipSync } from "fflate";
import { kml, gpx } from "@tmcw/togeojson";

export const GEOFILE_ACCEPT = [
  ".shp,.shx,.dbf,.prj,.cpg,.sbn,.sbx",
  ".zip,.kmz,.ipk,.lpk,.lpkx,.mpk,.mpkx",
  ".kml,.gpx,.xml",
  ".geojson,.json",
].join(",");

// Shapefile parts that carry data; .shx/.sbn/.sbx are indexes the parser
// doesn't need, so they are accepted but ignored.
const SHAPEFILE_PARTS = ["shp", "dbf", "prj", "cpg"];
const SHAPEFILE_INDEXES = ["shx", "sbn", "sbx"];
// .lpk/.mpk (ArcGIS layer/map packages) are 7-Zip archives; the rest are ZIP.
const ARCHIVES = ["zip", "kmz", "ipk", "lpk", "lpkx", "mpk", "mpkx"];
const XML_FORMATS = ["kml", "gpx", "xml"];
const JSON_FORMATS = ["geojson", "json"];
const MAX_ARCHIVE_DEPTH = 3;
// Archives are unpacked in memory; beyond this the tab risks running out.
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
// System/lock files that show up in data folders; never worth reporting.
const IGNORED = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$|\.lock$/i;

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const SEVEN_ZIP_MAGIC = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];

const startsWith = (bytes, magic) => magic.every((b, i) => bytes[i] === b);

const splitName = (fileName) => {
  const dot = fileName.lastIndexOf(".");
  if (dot === -1) return [fileName, ""];
  return [fileName.slice(0, dot), fileName.slice(dot + 1).toLowerCase()];
};

const baseName = (path) => splitName(path.split("/").pop())[0];

// Folder uploads carry the path inside the folder (webkitRelativePath);
// grouping by it keeps same-named shapefiles in different folders apart.
const filePath = (file) => file.webkitRelativePath || file.name;

const formatSize = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const isLngLat = (pos) =>
  Array.isArray(pos) &&
  Number.isFinite(pos[0]) &&
  Number.isFinite(pos[1]) &&
  Math.abs(pos[0]) <= 180 &&
  Math.abs(pos[1]) <= 90;

const hasValidCoords = (coords) => {
  if (!Array.isArray(coords) || !coords.length) return false;
  if (typeof coords[0] === "number" || coords[0] === null) {
    return isLngLat(coords);
  }
  return coords.every(hasValidCoords);
};

const isValidGeometry = (geometry) => {
  if (!geometry) return false;
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries?.length > 0 && geometry.geometries.every(isValidGeometry);
  }
  return hasValidCoords(geometry.coordinates);
};

// Splits features into drawable ones and ones with no geometry (e.g. KML
// placemarks that only hold text) or invalid coordinates (e.g. ArcGIS "empty"
// points stored as -1.8e308, or data still in a projected CRS).
const cleanCollection = (geojson) => {
  const all = (geojson.features || []).filter((f) => f && f.geometry);
  const features = all.filter((f) => isValidGeometry(f.geometry));
  return {
    data: { type: "FeatureCollection", features },
    invalid: all.length - features.length,
  };
};

const createReport = () => {
  const report = { layers: [], messages: [] };
  const add = (type) => (text) => report.messages.push({ type, text });
  report.success = add("success");
  report.warning = add("warning");
  report.error = add("error");
  report.addLayer = (name, geojson, source, { hasPrj } = {}) => {
    const { data, invalid } = cleanCollection(geojson);
    if (!data.features.length && invalid) {
      // Nothing is in lng/lat range: the data was never reprojected.
      report.error(
        hasPrj === false
          ? `${name}: coordinates aren't longitude/latitude and there is no .prj file; include the .prj so they can be converted`
          : `${name}: coordinates aren't valid longitude/latitude; the projection may be unsupported`,
      );
      return;
    }
    if (!data.features.length) {
      report.warning(`${name}: no features with geometry found in ${source}`);
      return;
    }
    if (invalid) {
      report.warning(
        `${name}: skipped ${plural(invalid, "feature")} with empty or invalid coordinates`,
      );
    }
    report.layers.push({ name, data, source });
    report.success(
      `${name}: ${plural(data.features.length, "feature")} read from ${source}`,
    );
  };
  return report;
};

// The <name> of the KML <Document>/<Folder>, not of the first placemark.
const kmlTitle = (doc) => {
  const container = Array.from(doc.documentElement.childNodes).find((n) =>
    ["Document", "Folder"].includes(n.localName),
  );
  const nameNode = container
    ? Array.from(container.childNodes).find((n) => n.localName === "name")
    : null;
  return nameNode?.textContent?.trim();
};

// --- Individual formats ---------------------------------------------------

const readShapefileSet = async (base, parts, report) => {
  const name = baseName(base);
  if (!parts.shp) {
    const received = Object.keys(parts).map((ext) => `.${ext}`).join(", ");
    report.error(
      `${name}: missing ${name}.shp (the geometry file is required). Received only ${received}; select the .shp together with the other parts.`,
    );
    return;
  }
  try {
    const result = await shp({
      shp: await parts.shp.arrayBuffer(),
      dbf: parts.dbf && (await parts.dbf.arrayBuffer()),
      prj: parts.prj && (await parts.prj.text()),
      cpg: parts.cpg && (await parts.cpg.text()),
    });
    const before = report.layers.length;
    report.addLayer(name, result, "shapefile", { hasPrj: Boolean(parts.prj) });
    if (!parts.prj && report.layers.length > before) {
      report.warning(`${name}: no .prj file, assuming WGS84 coordinates`);
    }
  } catch (err) {
    report.error(`${name}: could not read shapefile (${err.message})`);
  }
};

// ArcGIS metadata (*.shp.xml) sits next to every shapefile, and packages add
// bookkeeping XML (esriinfo/iteminfo.xml); both are skipped quietly. Other
// unknown XML is reported only when uploaded directly.
const readXml = async (file, report, depth) => {
  const name = baseName(file.name);
  const doc = new DOMParser().parseFromString(await file.text(), "text/xml");
  if (doc.getElementsByTagName("parsererror").length) {
    report.error(`${file.name}: not valid XML`);
    return;
  }
  const root = doc.documentElement.localName.toLowerCase();

  if (root === "kml") {
    report.addLayer(kmlTitle(doc) || name, kml(doc), "KML");
  } else if (root === "gpx") {
    report.addLayer(name, gpx(doc), "GPX");
  } else if (depth > 0 || root === "metadata" || /\.shp\.xml$/i.test(file.name)) {
    // nothing to draw
  } else {
    report.error(
      `${file.name}: unsupported XML type <${root}> (supported: KML, GPX)`,
    );
  }
};

const readJson = async (file, report) => {
  try {
    const json = JSON.parse(await file.text());
    const collection =
      json.type === "FeatureCollection"
        ? json
        : json.type === "Feature"
          ? { features: [json] }
          : json.type && json.coordinates
            ? { features: [{ type: "Feature", properties: {}, geometry: json }] }
            : null;
    if (!collection) {
      report.error(`${file.name}: JSON is not GeoJSON`);
      return;
    }
    report.addLayer(baseName(file.name), collection, "GeoJSON");
  } catch (err) {
    report.error(`${file.name}: could not read JSON (${err.message})`);
  }
};

const unpackZip = (bytes) =>
  Object.entries(unzipSync(bytes)).map(([path, data]) => ({ path, data }));

// 7-Zip runs as WebAssembly; it's imported on first use so apps that never
// see a 7-Zip package don't download it.
const unpack7z = async (bytes) => {
  const { default: SevenZip } = await import("7z-wasm");
  const sevenZip = await SevenZip({ print: () => {}, printErr: () => {} });
  const { FS } = sevenZip;
  FS.writeFile("/archive.7z", bytes);
  FS.mkdir("/out");
  sevenZip.callMain(["x", "/archive.7z", "-o/out", "-y"]);

  const entries = [];
  const walk = (dir) => {
    FS.readdir(dir).forEach((entry) => {
      if (entry === "." || entry === "..") return;
      const path = `${dir}/${entry}`;
      if (FS.isDir(FS.stat(path).mode)) {
        walk(path);
      } else {
        entries.push({ path: path.slice("/out/".length), data: FS.readFile(path) });
      }
    });
  };
  walk("/out");
  return entries;
};

// Archives (.zip, .kmz, .ipk, .lpk, .mpk…) are unpacked and their contents
// processed like any other upload, so a package can hold shapefiles, KML,
// GPX or GeoJSON.
const readArchive = async (file, report, depth) => {
  if (depth >= MAX_ARCHIVE_DEPTH) {
    report.error(`${file.name}: archives nested too deeply`);
    return;
  }

  if (file.size > MAX_ARCHIVE_BYTES) {
    report.warning(
      `${filePath(file)}: ${formatSize(file.size)} archive is too large to unpack in the browser (limit ${formatSize(MAX_ARCHIVE_BYTES)}); extract it and upload the folder instead`,
    );
    return;
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries;
  try {
    if (startsWith(bytes, ZIP_MAGIC)) {
      entries = unpackZip(bytes);
    } else if (startsWith(bytes, SEVEN_ZIP_MAGIC)) {
      entries = await unpack7z(bytes);
    } else {
      report.error(`${file.name}: not a ZIP or 7-Zip package`);
      return;
    }
  } catch (err) {
    report.error(`${file.name}: could not unpack (${err.message})`);
    return;
  }

  const inner = entries
    .filter(({ path, data }) => data.length && !path.includes("__MACOSX/"))
    .map(({ path, data }) => new File([data], path));

  if (inner.some((f) => /\.gdb\//i.test(f.name))) {
    report.warning(
      `${file.name}: contains a file geodatabase (.gdb), which can't be read in the browser; export those layers to shapefile`,
    );
  }

  const before = report.layers.length;
  // eslint-disable-next-line no-use-before-define
  await readFiles(inner, report, depth + 1);
  if (report.layers.length === before) {
    report.error(`${file.name}: no supported map data found inside`);
  }
};

// --- Entry point ------------------------------------------------------------

const readFiles = async (files, report, depth) => {
  const shapefileSets = new Map();

  const skipped = [];

  for (const file of files) {
    const path = filePath(file);
    if (IGNORED.test(path)) continue;
    const [base, ext] = splitName(path);
    if (SHAPEFILE_PARTS.includes(ext)) {
      if (!shapefileSets.has(base)) shapefileSets.set(base, {});
      shapefileSets.get(base)[ext] = file;
    } else if (SHAPEFILE_INDEXES.includes(ext)) {
      // not needed for drawing
    } else if (ARCHIVES.includes(ext)) {
      await readArchive(file, report, depth);
    } else if (XML_FORMATS.includes(ext)) {
      await readXml(file, report, depth);
    } else if (JSON_FORMATS.includes(ext)) {
      await readJson(file, report);
    } else {
      skipped.push(path);
    }
  }

  // One summary line instead of a warning per file (folders can hold many).
  if (depth === 0 && skipped.length) {
    const sample = skipped.slice(0, 3).join(", ");
    const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : "";
    report.warning(
      `Skipped ${skipped.length} unsupported file${skipped.length === 1 ? "" : "s"}: ${sample}${more}`,
    );
  }

  for (const [base, parts] of shapefileSets) {
    await readShapefileSet(base, parts, report);
  }
};

/**
 * Converts uploaded GIS files to WGS84 GeoJSON layers.
 * Supports shapefiles (parts selected together, matched by name), .zip,
 * .kmz, .ipk and ArcGIS .lpk/.mpk packages, KML/GPX (.kml, .gpx, .xml) and
 * GeoJSON.
 *
 * @returns {Promise<{
 *   layers: { name: string, data: object, source: string }[],
 *   messages: { type: "success" | "warning" | "error", text: string }[],
 * }>}
 */
export const parseGeoFiles = async (fileList) => {
  const report = createReport();
  const files = Array.from(fileList || []);
  if (!files.length) {
    report.error("No files selected.");
  } else {
    await readFiles(files, report, 0);
    if (!report.layers.length && !report.messages.some((m) => m.type === "error")) {
      report.error("No map data found in the selected files.");
    }
  }
  return { layers: report.layers, messages: report.messages };
};
