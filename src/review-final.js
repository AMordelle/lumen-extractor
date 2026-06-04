import fs from "node:fs/promises";
import path from "node:path";
import { isEditorialReviewReasonOnly } from "./editorial-uncertainties.js";

const REVIEW_FINAL_DIR = path.join("output", "review-final");

const TYPE_LABELS = new Map([
  ["continuity_contradiction", "Continuidad contradictoria"],
  ["continuity_unresolved", "Continuidad no resuelta"],
  ["uncertain_word", "Palabra incierta"],
  ["chapter_transition_warning", "Advertencia de transición de capítulo"],
  ["structural_warning", "Advertencia estructural"],
  ["manual_review_required", "Revisión manual requerida"],
  ["other", "Otro"],
]);

const REVIEW_SIGNAL_PATTERNS = [
  /\b(?:ilegible|borros[ao]s?|dudos[ao]s?|inciert[ao]s?|incomplet[ao]s?|cortad[ao]s?)\b/iu,
  /\[(?:\?|ilegible|dudoso|incierto|incompleto|cortado)[^\]]*\]/iu,
  /\((?:\?|ilegible|dudoso|incierto|incompleto|cortado)[^)]*\)/iu,
  /\{(?:\?|ilegible|dudoso|incierto|incompleto|cortado)[^}]*\}/iu,
  /(?:\?{2,}|…|_\s*_)/u,
];

function usage() {
  console.log("Uso: npm run review-final -- <document-json>");
  console.log("Ejemplo: npm run review-final -- output/document/AI156_0018__AI156_0073.json");
}

function documentStem(documentPath) {
  return path.basename(String(documentPath), ".json");
}

function normalizeBookName(book) {
  if (typeof book !== "string") return null;
  const normalized = book.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
  return normalized || null;
}

function referenceKey(book, chapter, verse) {
  return `${normalizeBookName(book) || "null"}|${chapter ?? "null"}|${verse ?? "null"}`;
}

function stringifyReferenceParts(book, chapter, verse) {
  return `${book ?? "null"}/${chapter ?? "null"}/${verse ?? "null"}`;
}

function flattenDocumentVerses(documentPayload) {
  const verses = [];
  for (const bookNode of documentPayload?.books || []) {
    for (const chapterNode of bookNode?.chapters || []) {
      for (const verseNode of chapterNode?.verses || []) {
        if (!verseNode || typeof verseNode.text !== "string") continue;
        verses.push({
          book: bookNode?.book ?? null,
          chapter: chapterNode?.chapter ?? null,
          verse: verseNode?.verse ?? null,
          text: verseNode.text,
          sources: Array.isArray(verseNode.sources) ? verseNode.sources : [],
        });
      }
    }
  }
  return verses;
}

function buildVerseIndexes(verses) {
  const byReference = new Map();
  const byImage = new Map();

  for (const verse of verses) {
    const refKey = referenceKey(verse.book, verse.chapter, verse.verse);
    if (!byReference.has(refKey)) byReference.set(refKey, []);
    byReference.get(refKey).push(verse);

    for (const source of verse.sources) {
      if (!source?.image) continue;
      if (!byImage.has(source.image)) byImage.set(source.image, []);
      byImage.get(source.image).push(verse);
    }
  }

  return { byReference, byImage };
}

function firstMatchingVerse(indexes, { book = null, chapter = null, verse = null, image = null } = {}) {
  if (book !== null || chapter !== null || verse !== null) {
    const matches = indexes.byReference.get(referenceKey(book, chapter, verse));
    if (matches?.length) return matches[0];
  }
  if (image) {
    const matches = indexes.byImage.get(image);
    if (matches?.length) return matches[0];
  }
  return null;
}

function parseConnectionWarning(message) {
  const match = String(message).match(/\b([^\s|]+?\.(?:jpg|jpeg|png))\|([^\s|]+?\.(?:jpg|jpeg|png))\|([^|]+)\|([^|]+)\|([^\s.]+)\.?/iu);
  if (!match) return null;
  const [, fromImage, toImage, bookRaw, chapterRaw, verseRaw] = match;
  const toNumberOrNull = (value) => {
    if (value === "null") return null;
    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? value : parsed;
  };
  return {
    fromImage,
    toImage,
    book: bookRaw === "null" ? null : bookRaw,
    chapter: toNumberOrNull(chapterRaw),
    verse: toNumberOrNull(verseRaw),
  };
}

function parseReviewSignalWarning(message) {
  const match = String(message).match(/\ben\s+([^\s]+)\s+\(([^/]+)\/([^/]+)\/([^)]*)\)/iu)
    || String(message).match(/\bpara\s+([^\s]+)\s+\(([^/]+)\/([^/]+)\/([^)]*)\)/iu);
  if (!match) return null;
  const [, image, bookRaw, chapterRaw, verseRaw] = match;
  const toNumberOrNull = (value) => {
    if (value === "null") return null;
    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? value : parsed;
  };
  return {
    image,
    book: bookRaw === "null" ? null : bookRaw,
    chapter: toNumberOrNull(chapterRaw),
    verse: toNumberOrNull(verseRaw),
  };
}

function parseUnresolvedWarning(message) {
  const match = String(message).match(/fragmento en\s+([^\s]+)\s+\(([^/]+)\/([^/]+)\/([^)]*)\)/iu);
  if (!match) return null;
  const [, image, bookRaw, chapterRaw, verseRaw] = match;
  const toNumberOrNull = (value) => {
    if (value === "null") return null;
    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? value : parsed;
  };
  return {
    image,
    book: bookRaw === "null" ? null : bookRaw,
    chapter: toNumberOrNull(chapterRaw),
    verse: toNumberOrNull(verseRaw),
  };
}

function classifyWarning(message) {
  const value = String(message || "");
  if (/continuidad contradictoria/iu.test(value)) return "continuity_contradiction";
  if (/revisión textual|palabras inciertas|palabra incierta|nota de revisión|requires_review=true/iu.test(value)) return "uncertain_word";
  if (/continuidad no resuelta|fragmento/iu.test(value)) return "continuity_unresolved";
  if (/continuidad aplicada con revisión pendiente/iu.test(value)) return "manual_review_required";
  if (/cap[ií]tulo|transici[oó]n/iu.test(value)) return "chapter_transition_warning";
  if (/estructura|estructural|duplicad|normaliz|fusion|referencia/iu.test(value)) return "structural_warning";
  if (/manual|revisi[oó]n/iu.test(value)) return "manual_review_required";
  return "other";
}

function itemImage(parsed, verse) {
  return parsed?.image ?? parsed?.fromImage ?? verse?.sources?.find((source) => source?.image)?.image ?? null;
}

function itemFromWarning(message, indexes) {
  const type = classifyWarning(message);
  const parsed = type === "continuity_unresolved"
    ? parseUnresolvedWarning(message)
    : type === "uncertain_word"
      ? parseReviewSignalWarning(message)
      : parseConnectionWarning(message);
  const verse = firstMatchingVerse(indexes, parsed || {});
  return {
    type,
    book: verse?.book ?? parsed?.book ?? null,
    chapter: verse?.chapter ?? parsed?.chapter ?? null,
    verse: verse?.verse ?? parsed?.verse ?? null,
    image: itemImage(parsed, verse),
    reason: message,
    text: verse?.text ?? "",
    source: "document-warning",
  };
}

function itemFromPendingReference(verse) {
  return {
    type: "structural_warning",
    book: verse.book,
    chapter: verse.chapter,
    verse: verse.verse,
    image: verse.sources?.find((source) => source?.image)?.image ?? null,
    reason: `Referencia pendiente en documento final (${stringifyReferenceParts(verse.book, verse.chapter, verse.verse)}).`,
    text: verse.text,
    source: "document-reference",
  };
}

function reviewSignalReason(text) {
  for (const pattern of REVIEW_SIGNAL_PATTERNS) {
    const match = text.match(pattern);
    if (match) return `El texto final conserva una señal de revisión: ${match[0]}`;
  }
  return null;
}

function itemFromReviewSignal(verse, reason) {
  return {
    type: "uncertain_word",
    book: verse.book,
    chapter: verse.chapter,
    verse: verse.verse,
    image: verse.sources?.find((source) => source?.image)?.image ?? null,
    reason,
    text: verse.text,
    source: "document-text",
  };
}

function normalizeReason(reason) {
  return String(reason || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function hasDocumentReference(item) {
  return item.book !== null || item.chapter !== null || item.verse !== null;
}

function reviewProblemSignature(item) {
  const normalizedReason = normalizeReason(item.reason);
  if (item.type === "uncertain_word" && hasDocumentReference(item) && /^(palabras inciertas|nota de revision|revision textual|el texto final conserva)\b/u.test(normalizedReason)) {
    return "textual_extractor_signal";
  }
  return normalizedReason;
}

function reviewItemKey(item) {
  return JSON.stringify([
    item.type,
    normalizeBookName(item.book),
    item.chapter ?? null,
    item.verse ?? null,
    item.image ?? null,
    item.text ?? "",
    reviewProblemSignature(item),
  ]);
}

function consolidateItems(items) {
  const byKey = new Map();
  const consolidated = [];
  const filteredEditorial = [];

  for (const item of items) {
    if (item.type === "uncertain_word" && isEditorialReviewReasonOnly(item.reason)) {
      filteredEditorial.push(item);
      continue;
    }

    const key = reviewItemKey(item);
    const existing = byKey.get(key);
    if (!existing) {
      const copy = { ...item };
      byKey.set(key, { item: copy, reasons: [item.reason].filter(Boolean) });
      consolidated.push(copy);
      continue;
    }

    if (item.reason && !existing.reasons.includes(item.reason)) existing.reasons.push(item.reason);
    existing.item.reason = existing.reasons.join(" | ");
  }

  const reviewSignalsConsolidated = [...byKey.values()]
    .filter((entry) => entry.reasons.length > 1)
    .map((entry) => ({
      book: entry.item.book,
      chapter: entry.item.chapter,
      verse: entry.item.verse,
      type: entry.item.type,
      image: entry.item.image ?? null,
      text: entry.item.text,
      merged_reasons: entry.reasons,
      final_reason: entry.item.reason,
    }));

  return { items: consolidated, reviewSignalsConsolidated, filteredEditorial };
}

function buildReviewFinal(documentPayload, stem) {
  const metadata = documentPayload?.metadata || {};
  const verses = flattenDocumentVerses(documentPayload);
  const indexes = buildVerseIndexes(verses);
  const items = [];

  for (const warning of metadata.warnings || []) {
    if (typeof warning !== "string" || warning.trim() === "") continue;
    items.push(itemFromWarning(warning, indexes));
  }

  for (const verse of verses) {
    if (verse.book === null || verse.chapter === null || verse.verse === null) {
      items.push(itemFromPendingReference(verse));
    }

    const signalReason = reviewSignalReason(verse.text);
    if (signalReason) items.push(itemFromReviewSignal(verse, signalReason));
  }

  if (metadata.requires_manual_review === true && items.length === 0) {
    items.push({
      type: "manual_review_required",
      book: null,
      chapter: null,
      verse: null,
      reason: "metadata.requires_manual_review=true en el documento final, sin warning específico asociado.",
      text: "",
      source: "document-metadata",
    });
  }

  const consolidated = consolidateItems(items);
  return {
    document: stem,
    requires_manual_review: consolidated.items.length > 0,
    items: consolidated.items,
    metadata: {
      total_items: consolidated.items.length,
      generated_at: new Date().toISOString(),
      review_signals_consolidated: [
        ...(Array.isArray(metadata.review_signals_consolidated) ? metadata.review_signals_consolidated : []),
        ...consolidated.reviewSignalsConsolidated,
      ],
      editorial_uncertainties_filtered: [
        ...(Array.isArray(metadata.editorial_uncertainties_filtered) ? metadata.editorial_uncertainties_filtered : []),
        ...consolidated.filteredEditorial.map((item) => ({
          book: item.book,
          chapter: item.chapter,
          verse: item.verse,
          image: item.image ?? null,
          original_uncertain_word: item.reason,
          reason: "Motivo editorial residual filtrado en review-final.",
        })),
      ],
    },
  };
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

function renderMarkdown(summary) {
  const lines = ["# Revisión final", "", `Documento: ${summary.document}`, `Requiere revisión manual: ${summary.requires_manual_review ? "sí" : "no"}`, `Total de items: ${summary.metadata.total_items}`, `Generado: ${summary.metadata.generated_at}`, ""];

  if (!summary.items.length) {
    lines.push("No se detectaron problemas pendientes después del pipeline completo.", "");
    return `${lines.join("\n")}\n`;
  }

  for (const item of summary.items) {
    lines.push(`## ${renderReference(item)}`, "");
    lines.push("Tipo:", TYPE_LABELS.get(item.type) || item.type, "");
    lines.push("Motivo:", item.reason || "", "");
    lines.push("Texto:", item.text || "", "");
    lines.push("Fuente:", item.source || "", "");
    lines.push("------------------------------------------------", "");
  }

  lines.push("Clasificación recomendada:", "");
  lines.push("- continuity_contradiction");
  lines.push("- continuity_unresolved");
  lines.push("- uncertain_word");
  lines.push("- chapter_transition_warning");
  lines.push("- structural_warning");
  lines.push("- manual_review_required");
  lines.push("- other");
  lines.push("");

  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
}

async function buildReviewFinalFromFile(inputPath) {
  const raw = await fs.readFile(inputPath, "utf8");
  const payload = JSON.parse(raw);
  const stem = documentStem(inputPath);
  const summary = buildReviewFinal(payload, stem);

  await fs.mkdir(REVIEW_FINAL_DIR, { recursive: true });
  const jsonPath = path.join(REVIEW_FINAL_DIR, `${stem}.review-final.json`);
  const mdPath = path.join(REVIEW_FINAL_DIR, `${stem}.review-final.md`);
  await fs.writeFile(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await fs.writeFile(mdPath, renderMarkdown(summary), "utf8");
  return { summary, jsonPath, mdPath };
}

async function main() {
  const [inputPath, ...extra] = process.argv.slice(2);
  if (!inputPath || extra.length) {
    usage();
    process.exit(1);
  }

  const { summary, jsonPath, mdPath } = await buildReviewFinalFromFile(inputPath);
  console.log(`Review final generado: ${jsonPath}`);
  console.log(`Markdown generado: ${mdPath}`);
  console.log(`Items pendientes: ${summary.metadata.total_items}`);
}

main().catch((error) => {
  console.error("Error generando review-final:", error.message);
  process.exit(1);
});
