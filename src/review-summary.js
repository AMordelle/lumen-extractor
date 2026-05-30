import fs from "node:fs/promises";
import path from "node:path";
import { canonicalRangeStem, imageNameFromStem, imageStem, reviewJsonName } from "./naming.js";

const REVIEW_DIR = path.join("output", "review");
const REVIEW_SUMMARY_DIR = path.join("output", "review-summary");

function usage() {
  console.log("Uso: npm run review-summary -- <inicio> <fin>");
  console.log("Ejemplo: npm run review-summary -- AI156_0018 AI156_0073");
}

function parseImageToken(input) {
  const stem = imageStem(input);
  const match = stem.match(/^(.*?)(\d+)$/);
  if (!match) {
    throw new Error(`No se pudo interpretar el nombre de imagen como rango numérico: ${input}`);
  }
  return {
    stem,
    prefix: match[1],
    numberText: match[2],
    number: Number.parseInt(match[2], 10),
    width: match[2].length,
  };
}

function expandRange(fromInput, toInput) {
  const from = parseImageToken(fromInput);
  const to = parseImageToken(toInput);

  if (from.prefix !== to.prefix) {
    throw new Error(`Los extremos del rango no comparten prefijo: ${from.stem} / ${to.stem}`);
  }
  if (from.width !== to.width) {
    throw new Error(`Los extremos del rango no usan el mismo ancho numérico: ${from.stem} / ${to.stem}`);
  }
  if (from.number > to.number) {
    throw new Error(`El inicio del rango debe ser menor o igual al fin: ${from.stem} / ${to.stem}`);
  }

  const images = [];
  for (let current = from.number; current <= to.number; current += 1) {
    images.push(imageNameFromStem(`${from.prefix}${String(current).padStart(from.width, "0")}`));
  }
  return images;
}

function reviewPathForImage(image) {
  return path.join(REVIEW_DIR, reviewJsonName(image));
}

function normalizeReasons(reviewItem) {
  if (Array.isArray(reviewItem?.reasons)) {
    return reviewItem.reasons.filter((reason) => typeof reason === "string");
  }
  if (typeof reviewItem?.reason === "string") return [reviewItem.reason];
  return [];
}

function summarizeReviewItem(reviewItem, image, sourceReview) {
  const reasons = normalizeReasons(reviewItem);
  return {
    image,
    book: reviewItem?.book ?? null,
    chapter: reviewItem?.chapter ?? null,
    verse: reviewItem?.verse ?? null,
    reason: reasons.join("; "),
    text: typeof reviewItem?.text === "string" ? reviewItem.text : "",
    source_review: sourceReview,
  };
}

async function readReviewFile(image) {
  const sourceReview = reviewPathForImage(image);
  try {
    const raw = await fs.readFile(sourceReview, "utf8");
    const payload = JSON.parse(raw);
    const reviewImage = typeof payload?.image === "string" && payload.image.trim() !== "" ? payload.image : image;
    const items = Array.isArray(payload?.items)
      ? payload.items.map((item) => summarizeReviewItem(item, reviewImage, sourceReview))
      : [];
    return { sourceReview, items, invalid: null };
  } catch (error) {
    if (error?.code === "ENOENT") return { sourceReview, items: null, missing: true, invalid: null };
    return { sourceReview, items: null, missing: false, invalid: error.message };
  }
}

function renderReference(item) {
  const parts = [];
  if (item.book) parts.push(item.book);
  if (item.chapter !== null && item.chapter !== undefined) {
    const verse = item.verse !== null && item.verse !== undefined ? `:${item.verse}` : "";
    parts.push(`${item.chapter}${verse}`);
  } else if (item.verse !== null && item.verse !== undefined) {
    parts.push(`Versículo ${item.verse}`);
  }
  return parts.length ? parts.join(" ") : "Referencia sin identificar";
}

function renderMarkdown(summary, rangeStem) {
  const lines = [`# Concentrado de revisión manual — ${rangeStem}`, ""];
  const itemsByImage = new Map();

  for (const item of summary.items) {
    if (!itemsByImage.has(item.image)) itemsByImage.set(item.image, []);
    itemsByImage.get(item.image).push(item);
  }

  for (const [image, items] of itemsByImage.entries()) {
    lines.push(`## ${image}`, "");
    for (const item of items) {
      lines.push(`### ${renderReference(item)}`);
      lines.push(`Razón: ${item.reason || ""}`);
      lines.push(`Texto: ${item.text || ""}`);
      lines.push(`Archivo origen: ${item.source_review}`);
      lines.push("");
    }
  }

  lines.push("## Metadata", "");
  lines.push(`- Total de items: ${summary.metadata.total_items}`);
  lines.push(`- Páginas con revisión: ${summary.metadata.pages_with_review}`);
  lines.push(`- Archivos review leídos: ${summary.metadata.review_files_read.length}`);
  lines.push(`- Archivos review faltantes: ${summary.metadata.missing_review_files.length}`);
  if (summary.metadata.invalid_review_files.length) {
    lines.push(`- Archivos review inválidos: ${summary.metadata.invalid_review_files.length}`);
  }
  lines.push("");

  if (summary.metadata.missing_review_files.length) {
    lines.push("## Review JSON faltantes", "");
    summary.metadata.missing_review_files.forEach((file) => lines.push(`- ${file}`));
    lines.push("");
  }

  if (summary.metadata.invalid_review_files.length) {
    lines.push("## Review JSON inválidos", "");
    summary.metadata.invalid_review_files.forEach((entry) => lines.push(`- ${entry.file}: ${entry.error}`));
    lines.push("");
  }

  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
}

async function buildReviewSummary(fromInput, toInput) {
  const images = expandRange(fromInput, toInput);
  const rangeStem = canonicalRangeStem(images);
  const items = [];
  const reviewFilesRead = [];
  const missingReviewFiles = [];
  const invalidReviewFiles = [];
  const pagesWithReview = new Set();

  for (const image of images) {
    const result = await readReviewFile(image);
    if (result.missing) {
      missingReviewFiles.push(result.sourceReview);
      continue;
    }
    if (result.invalid) {
      invalidReviewFiles.push({ file: result.sourceReview, error: result.invalid });
      continue;
    }

    reviewFilesRead.push(result.sourceReview);
    if (result.items.length > 0) {
      pagesWithReview.add(image);
      items.push(...result.items);
    }
  }

  const summary = {
    range: {
      from: images[0],
      to: images[images.length - 1],
    },
    items,
    metadata: {
      total_items: items.length,
      pages_with_review: pagesWithReview.size,
      review_files_read: reviewFilesRead,
      missing_review_files: missingReviewFiles,
      invalid_review_files: invalidReviewFiles,
    },
  };

  await fs.mkdir(REVIEW_SUMMARY_DIR, { recursive: true });
  const jsonPath = path.join(REVIEW_SUMMARY_DIR, `${rangeStem}.review-summary.json`);
  const markdownPath = path.join(REVIEW_SUMMARY_DIR, `${rangeStem}.review-summary.md`);
  await fs.writeFile(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await fs.writeFile(markdownPath, renderMarkdown(summary, rangeStem), "utf8");

  return { jsonPath, markdownPath, summary };
}

async function main() {
  const [fromInput, toInput] = process.argv.slice(2);
  if (!fromInput || !toInput) {
    usage();
    process.exit(1);
  }

  const { jsonPath, markdownPath, summary } = await buildReviewSummary(fromInput, toInput);
  console.log(`Concentrado JSON: ${jsonPath}`);
  console.log(`Concentrado Markdown: ${markdownPath}`);
  console.log(`Items: ${summary.metadata.total_items}`);
  console.log(`Review faltantes: ${summary.metadata.missing_review_files.length}`);
}

main().catch((error) => {
  console.error("Error generando concentrado de revisión:", error.message);
  process.exit(1);
});
