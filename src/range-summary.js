import fs from "node:fs/promises";
import path from "node:path";
import { canonicalRangeStem, imageNameFromStem } from "./naming.js";

const RANGE_DIR = path.resolve("output/ranges");
const PROCESSED_STATUSES = new Set(["extracted", "already_extracted"]);

export function isRangeSummaryInput(input) {
  return /\.range\.json$/i.test(path.basename(String(input || "").trim()));
}

export async function resolveRangeSummaryPath(input) {
  const trimmed = String(input || "").trim();
  if (!trimmed) return null;
  const fileName = trimmed.endsWith(".range.json") ? path.basename(trimmed) : `${path.basename(trimmed)}.range.json`;
  const requestedPath = trimmed.includes("/") || trimmed.includes("\\") || path.isAbsolute(trimmed)
    ? (path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed))
    : path.join(RANGE_DIR, fileName);
  await fs.access(requestedPath);
  return requestedPath;
}

function rangeStemFromPath(filePath) {
  const base = path.basename(filePath);
  return base.replace(/\.range\.json$/i, "");
}

function rangeStemFromPayload(payload, filePath) {
  const from = payload?.range?.from;
  const to = payload?.range?.to;
  if (typeof from === "string" && typeof to === "string" && from.trim() && to.trim()) {
    return canonicalRangeStem([from, to]);
  }
  return rangeStemFromPath(filePath);
}

export async function loadProcessedImagesFromRangeSummary(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const payload = JSON.parse(raw);
  const processed = Array.isArray(payload?.processed) ? payload.processed : [];
  const images = processed
    .filter((item) => PROCESSED_STATUSES.has(item?.status))
    .map((item) => item?.image)
    .filter((image) => typeof image === "string" && image.trim() !== "")
    .map((image) => imageNameFromStem(image));

  return {
    path: filePath,
    rangeStem: rangeStemFromPayload(payload, filePath),
    images,
  };
}
