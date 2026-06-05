import fs from "node:fs/promises";
import path from "node:path";
import { imageNameFromGeneratedJsonPath, pageJsonName, rangeJsonName, resolveGeneratedJsonPath } from "./naming.js";
import { isRangeSummaryInput, loadProcessedImagesFromRangeSummary, resolveRangeSummaryPath } from "./range-summary.js";
import { cleanEditorialMarkers, splitVerseReviewSignals } from "./editorial-uncertainties.js";

const PAGES_JSON_DIR = path.resolve("output/pages_json");
const CONTINUITY_DIR = path.resolve("output/continuity");
const DOCUMENT_DIR = path.resolve("output/document");

function recordEditorialMarkerRemoval(metadata, entry, markers, originalText, cleanedText) {
  if (!metadata.editorial_markers_removed) metadata.editorial_markers_removed = [];
  metadata.editorial_markers_removed.push({
    image: entry.image,
    book: entry.book ?? null,
    chapter: entry.chapter ?? null,
    verse: entry.verse ?? null,
    markers,
    original_text: originalText,
    cleaned_text: cleanedText,
  });
}

function recordEditorialUncertaintySequenceRemoval(metadata, entry, sequences, originalText, cleanedText) {
  if (!metadata.editorial_uncertainty_sequences_removed) metadata.editorial_uncertainty_sequences_removed = [];
  for (const sequence of sequences) {
    metadata.editorial_uncertainty_sequences_removed.push({
      image: entry.image,
      book: entry.book ?? null,
      chapter: entry.chapter ?? null,
      verse: entry.verse ?? null,
      original_sequence: sequence.original_sequence,
      cleaned_sequence: sequence.cleaned_sequence,
      original_text: originalText,
      cleaned_text: cleanedText,
      reason: sequence.whether_interrogation_was_preserved
        ? "Marcador editorial eliminado preservando cierre interrogativo real."
        : "Secuencia visual de incertidumbre editorial eliminada del texto derivado.",
      whether_interrogation_was_preserved: sequence.whether_interrogation_was_preserved,
    });
  }
}

function usage() {
  console.log("Uso: npm run build-document -- <inputs>");
  console.log("Ejemplo: npm run build-document -- output/ranges/AI156_0018__AI156_0073.range.json");
}

async function normalizeInputArg(arg) {
  const trimmed = String(arg || "").trim();
  if (!trimmed) return null;
  if (isContinuityInput(trimmed)) {
    return { type: "continuity", path: path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed) };
  }
  if (isRangeSummaryInput(trimmed)) {
    return { type: "range", path: await resolveRangeSummaryPath(trimmed) };
  }
  return { type: "page", path: await resolveGeneratedJsonPath(PAGES_JSON_DIR, trimmed, pageJsonName(trimmed)) };
}

async function expandRangeInputToPagePaths(input) {
  const rangeSummary = await loadProcessedImagesFromRangeSummary(input.path);
  const pagePaths = await Promise.all(
    rangeSummary.images.map((image) => resolveGeneratedJsonPath(PAGES_JSON_DIR, image, pageJsonName(image))),
  );
  return { pagePaths, rangeStem: rangeSummary.rangeStem };
}

function getImageNameFromPath(jsonPath) {
  return imageNameFromGeneratedJsonPath(jsonPath);
}

function normalizeBookName(book) {
  if (typeof book !== "string") return null;
  return book.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
}

function BOOK_ALIASES() {
  return new Map([
    ["genesis", "Génesis"],
    ["genesis", "Génesis"],
    ["gen", "Génesis"],
    ["genesis", "Génesis"],
    ["éxodo", "Éxodo"],
    ["exodo", "Éxodo"],
    ["exodus", "Éxodo"],
  ]);
}

function canonicalBookName(book, knownByNorm) {
  if (typeof book !== "string" || book.trim() === "") return null;
  const norm = normalizeBookName(book);
  if (!norm) return book;
  const alias = BOOK_ALIASES().get(norm);
  if (alias) return alias;
  if (knownByNorm.has(norm)) return knownByNorm.get(norm);
  return book.trim().replace(/\s+/g, " ");
}

function verseKey(book, chapter, verse) {
  return `${normalizeBookName(book) || "null"}|${chapter ?? "null"}|${verse ?? "null"}`;
}

function connectionKey(c) {
  return `${c.from_image}|${c.to_image}|${verseKey(c.book ?? null, c.chapter ?? null, c.verse ?? null)}`;
}

function isContinuityInput(inputPath) {
  const value = String(inputPath);
  return value.includes(`${path.sep}output${path.sep}continuity${path.sep}`)
    || value.includes("/output/continuity/")
    || value.startsWith("output/continuity/")
    || value.includes("\\output\\continuity\\")
    || value.startsWith("output\\continuity\\");
}

function buildOutputFileName(images, outputStem = null) {
  return outputStem ? `${outputStem}.json` : rangeJsonName(images);
}

function addWarning(metadata, message, manual = true) {
  metadata.warnings.push(message);
  if (manual) metadata.requires_manual_review = true;
}

async function discoverContinuityFiles(pageImages) {
  const entries = await fs.readdir(CONTINUITY_DIR, { withFileTypes: true }).catch(() => []);
  const pageSet = new Set(pageImages);
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const filePath = path.join(CONTINUITY_DIR, entry.name);
    try {
      const raw = await fs.readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      const images = Array.isArray(parsed.images) ? parsed.images : [];
      const isRelevant = images.some((img) => pageSet.has(img));
      if (isRelevant) files.push(filePath);
    } catch {
      // archivo inválido: ignorar en descubrimiento automático
    }
  }
  return files.sort();
}

async function loadContinuityConnections(paths, metadata, allowedImages = null) {
  const byConnection = new Map();
  const usedFiles = new Set();

  for (const filePath of paths) {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    const connections = Array.isArray(parsed.connections) ? parsed.connections : [];
    let fileUsed = false;

    for (const c of connections) {
      if (!c || typeof c !== "object") continue;
      if (typeof c.resolved_text !== "string" || c.resolved_text.trim() === "") continue;
      if (allowedImages) {
        if (!allowedImages.has(c.from_image) || !allowedImages.has(c.to_image)) continue;
      }
      const key = connectionKey(c);
      const existing = byConnection.get(key);
      if (existing && existing.resolved_text !== c.resolved_text) {
        addWarning(metadata, `Continuidad contradictoria para ${key}.`);
        continue;
      }
      byConnection.set(key, c);
      fileUsed = true;
    }

    if (fileUsed) usedFiles.add(filePath);
  }

  return { byConnection, usedFiles: [...usedFiles].sort() };
}

function collectPageVerses(pagePath, parsed, pageIndex) {
  const image = parsed.image || getImageNameFromPath(pagePath);
  const verses = [];
  (parsed.sections || []).forEach((section, sectionIndex) => {
    (section.verses || []).forEach((v, verseIndex) => {
      if (!v || typeof v.text !== "string" || v.text.trim() === "") return;
      verses.push({
        image,
        pagePath,
        pageIndex,
        sectionIndex,
        verseIndex,
        book: section.book ?? null,
        chapter: section.chapter ?? null,
        verse: v.verse ?? null,
        text: v.text,
        position: v.position ?? null,
        is_partial: v.is_partial === true,
        uncertain_words: Array.isArray(v.uncertain_words) ? v.uncertain_words : [],
        requires_review: v.requires_review === true,
        review_notes: Array.isArray(v.review_notes) ? v.review_notes : [],
      });
    });
  });
  return verses;
}


function localFragmentId(entry) {
  return `${entry.image}|${entry.sectionIndex}|${entry.verseIndex}`;
}

function sameDocumentaryUnit(prev, next) {
  return prev.image === next.image
    && prev.sectionIndex === next.sectionIndex
    && normalizeBookName(prev.book) !== null
    && normalizeBookName(prev.book) === normalizeBookName(next.book)
    && prev.chapter !== null
    && prev.chapter === next.chapter;
}

function sameLocalColumnUnit(prev, next) {
  return prev.image === next.image
    && prev.sectionIndex !== next.sectionIndex
    && normalizeBookName(prev.book) !== null
    && normalizeBookName(prev.book) === normalizeBookName(next.book)
    && prev.chapter !== null
    && prev.chapter === next.chapter;
}

function hasTerminalPunctuation(text) {
  if (typeof text !== "string") return false;
  return /[.!?;:¿¡)]\s*$/u.test(text.trimEnd());
}

function hasFragmentStartMarker(entry) {
  return entry.position === "continues_from_previous_page" || entry.position === "fragment_without_visible_number";
}

function hasFragmentEndMarker(entry) {
  return entry.is_partial === true || entry.position === "continues_on_next_page" || /[-–—]\s*$/u.test(String(entry.text || "").trimEnd());
}

function hasLocalColumnCompatibleEnd(entry) {
  return hasFragmentEndMarker(entry) || !hasTerminalPunctuation(entry.text);
}

function joinLocalFragmentText(previousText, nextText) {
  const prev = String(previousText || "").trimEnd();
  const next = String(nextText || "").trimStart();

  if (!prev) return next;
  if (!next) return prev;

  if (/-\s*$/u.test(prev)) {
    const prevWithoutHyphen = prev.replace(/-\s*$/u, "");
    return `${prevWithoutHyphen}${next}`;
  }

  return `${prev} ${next}`;
}

function assessLocalContinuity(prev, next) {
  if (!sameDocumentaryUnit(prev, next)) return null;
  if (prev.verse === null) return null;

  const sameExplicitReference = next.verse !== null && next.verse === prev.verse;
  const inheritedReferenceFragment = next.verse === null && hasFragmentStartMarker(next);
  if (!sameExplicitReference && !inheritedReferenceFragment) return null;

  const structuralSignals = [];
  if (sameExplicitReference) structuralSignals.push("same_explicit_reference");
  if (inheritedReferenceFragment) structuralSignals.push("inherited_reference_fragment");
  if (hasFragmentEndMarker(prev)) structuralSignals.push("previous_fragment_marker");
  if (hasFragmentStartMarker(next)) structuralSignals.push("next_fragment_marker");
  if (!hasTerminalPunctuation(prev.text)) structuralSignals.push("previous_open_ending");

  const hasStrongPair = sameExplicitReference || (inheritedReferenceFragment && hasFragmentEndMarker(prev));
  if (!hasStrongPair || structuralSignals.length < 2) return null;

  return {
    book: prev.book,
    chapter: prev.chapter,
    verse: prev.verse,
    resolvedText: joinLocalFragmentText(prev.text, next.text),
    evidence: structuralSignals,
  };
}

function assessLocalColumnContinuity(prev, next) {
  if (!sameLocalColumnUnit(prev, next)) return null;
  if (!Number.isInteger(prev.verse)) return null;
  if (next.verse !== null) return null;
  if (!hasLocalColumnCompatibleEnd(prev)) return null;

  const structuralSignals = ["same_image", "same_book", "same_chapter", "inherited_reference_fragment"];
  if (hasFragmentStartMarker(next)) structuralSignals.push("next_fragment_marker");
  if (next.position === "starts_on_page") structuralSignals.push("next_starts_on_page");
  if (hasFragmentEndMarker(prev)) structuralSignals.push("previous_fragment_marker");
  if (!hasTerminalPunctuation(prev.text)) structuralSignals.push("previous_open_ending");

  return {
    book: prev.book,
    chapter: prev.chapter,
    verse: prev.verse,
    resolvedText: joinLocalFragmentText(prev.text, next.text),
    evidence: structuralSignals,
    reason: "Continuidad local resuelta dentro de la misma imagen cruzando límites de sección.",
  };
}

function registerLocalContinuity(metadata, prev, next, resolved) {
  metadata.local_documentary_continuities.push({
    reference: {
      book: resolved.book ?? null,
      chapter: resolved.chapter ?? null,
      verse: resolved.verse ?? null,
    },
    fragments: [
      {
        image: prev.image,
        section_index: prev.sectionIndex,
        verse_index: prev.verseIndex,
        book: prev.book ?? null,
        chapter: prev.chapter ?? null,
        verse: prev.verse ?? null,
        position: prev.position ?? null,
        is_partial: prev.is_partial === true,
        text: prev.text,
      },
      {
        image: next.image,
        section_index: next.sectionIndex,
        verse_index: next.verseIndex,
        book: next.book ?? null,
        chapter: next.chapter ?? null,
        verse: next.verse ?? null,
        position: next.position ?? null,
        is_partial: next.is_partial === true,
        text: next.text,
      },
    ],
    result: {
      book: resolved.book ?? null,
      chapter: resolved.chapter ?? null,
      verse: resolved.verse ?? null,
      text: resolved.resolvedText,
    },
    evidence: resolved.evidence,
  });
}


function registerLocalColumnContinuity(metadata, prev, next, resolved) {
  if (!metadata.local_column_continuities_resolved) metadata.local_column_continuities_resolved = [];
  metadata.local_column_continuities_resolved.push({
    image: prev.image,
    book: resolved.book ?? null,
    chapter: resolved.chapter ?? null,
    verse: resolved.verse ?? null,
    absorbed_fragment_reference: {
      book: next.book ?? null,
      chapter: next.chapter ?? null,
      verse: next.verse ?? null,
      position: next.position ?? null,
    },
    source_positions: [
      { image: prev.image, section_index: prev.sectionIndex, verse_index: prev.verseIndex, position: prev.position ?? null },
      { image: next.image, section_index: next.sectionIndex, verse_index: next.verseIndex, position: next.position ?? null },
    ],
    original_text_parts: [prev.text, next.text],
    final_text: resolved.resolvedText,
    reason: resolved.reason,
  });
}

function mergeReviewSignalsForLocalContinuity(prev, next, resolved) {
  return {
    ...prev,
    book: resolved.book,
    chapter: resolved.chapter,
    verse: resolved.verse,
    text: resolved.resolvedText,
    uncertain_words: [...prev.uncertain_words, ...next.uncertain_words],
    review_notes: [...prev.review_notes, ...next.review_notes],
    requires_review: prev.requires_review === true || next.requires_review === true,
  };
}

function findNextProcessedPageIndex(flatVerses, pageIndex) {
  for (const candidate of flatVerses) {
    if (candidate.pageIndex > pageIndex) return candidate.pageIndex;
  }
  return null;
}

function firstCompatibleEntryOnPage(flatVerses, pageIndex, entry) {
  const normBook = normalizeBookName(entry.book);
  if (!normBook || entry.chapter === null) return null;
  return flatVerses.find((candidate) => candidate.pageIndex === pageIndex
    && normalizeBookName(candidate.book) === normBook
    && candidate.chapter === entry.chapter) || null;
}

function nextPageStartsWithNextNumberedVerse(entry, flatVerses) {
  if (entry.verse === null || !Number.isInteger(entry.verse)) return null;
  if (entry.position !== "continues_on_next_page") return null;

  const nextPageIndex = findNextProcessedPageIndex(flatVerses, entry.pageIndex);
  if (nextPageIndex === null) return null;

  const firstCompatible = firstCompatibleEntryOnPage(flatVerses, nextPageIndex, entry);
  if (!firstCompatible) return null;
  if (firstCompatible.verse !== entry.verse + 1) return null;

  return { nextPageIndex, firstCompatible };
}

function recordFalsePositiveContinuityResolved(metadata, entry, resolution) {
  if (!metadata.false_positive_continuities_resolved) metadata.false_positive_continuities_resolved = [];
  metadata.false_positive_continuities_resolved.push({
    image: entry.image,
    book: entry.book ?? null,
    chapter: entry.chapter ?? null,
    verse: entry.verse ?? null,
    position: entry.position ?? null,
    next_image: resolution.firstCompatible.image,
    next_book: resolution.firstCompatible.book ?? null,
    next_chapter: resolution.firstCompatible.chapter ?? null,
    next_verse: resolution.firstCompatible.verse ?? null,
    reason: "Continuidad descartada porque la siguiente página inicia con el siguiente versículo numerado.",
  });
}

function assessLocalFalsePositiveContinuity(prev, next) {
  if (prev.image !== next.image) return null;
  if (!Number.isInteger(prev.verse) || next.verse !== prev.verse + 1) return null;
  if (!hasFragmentEndMarker(prev)) return null;

  const prevBookNormalized = normalizeBookName(prev.book);
  if (!prevBookNormalized || prevBookNormalized !== normalizeBookName(next.book)) return null;
  if (prev.chapter === null || prev.chapter !== next.chapter) return null;

  return {
    image: prev.image,
    book: prev.book,
    chapter: prev.chapter,
    verse: prev.verse,
    next_verse: next.verse,
    reason: "Continuidad descartada porque el siguiente fragmento local corresponde al siguiente versículo numerado.",
  };
}

function recordLocalFalsePositiveContinuityResolved(metadata, resolution) {
  if (!metadata.local_false_positive_continuities_resolved) metadata.local_false_positive_continuities_resolved = [];
  metadata.local_false_positive_continuities_resolved.push({
    image: resolution.image,
    book: resolution.book ?? null,
    chapter: resolution.chapter ?? null,
    verse: resolution.verse ?? null,
    next_verse: resolution.next_verse ?? null,
    reason: resolution.reason,
  });
}

function findContinuityForEntry(entry, byConnection) {
  if (entry.verse === null) return null;
  for (const c of byConnection.values()) {
    if (c.from_image !== entry.image) continue;
    if (verseKey(c.book ?? null, c.chapter ?? null, c.verse ?? null) !== verseKey(entry.book, entry.chapter, entry.verse)) continue;
    return c;
  }
  return null;
}

function recordEditorialUncertaintyFiltered(metadata, entry, originalUncertainWord, reason) {
  if (!metadata.editorial_uncertainties_filtered) metadata.editorial_uncertainties_filtered = [];
  metadata.editorial_uncertainties_filtered.push({
    image: entry.image,
    book: entry.book ?? null,
    chapter: entry.chapter ?? null,
    verse: entry.verse ?? null,
    original_uncertain_word: originalUncertainWord,
    reason,
  });
}

function recordDerivedReviewSignals(metadata, entry) {
  const signals = splitVerseReviewSignals({
    uncertainWords: entry.uncertain_words,
    reviewNotes: entry.review_notes,
    requiresReview: entry.requires_review,
  });

  for (const word of signals.editorialUncertainWords) {
    recordEditorialUncertaintyFiltered(metadata, entry, word, "Marcador editorial reconocible filtrado como incertidumbre no textual.");
  }
  for (const word of signals.mixedEditorialUncertainWords) {
    recordEditorialUncertaintyFiltered(metadata, entry, word, "Marcador editorial removido de incertidumbre textual mixta.");
  }
  for (const note of signals.editorialReviewNotes) {
    recordEditorialUncertaintyFiltered(metadata, entry, null, `Nota de revisión editorial filtrada: ${note}`);
  }

  const mergedReasons = [];
  if (signals.textualUncertainWords.length) mergedReasons.push(`palabras inciertas: ${signals.textualUncertainWords.join(", ")}`);
  if (signals.textualReviewNotes.length) mergedReasons.push(`notas: ${signals.textualReviewNotes.join("; ")}`);
  if (entry.requires_review === true && !signals.requiresReviewForEditorialOnly && !signals.hasTextualSignals) mergedReasons.push("requires_review=true");
  if (!mergedReasons.length) return;

  const finalReason = `Revisión textual en ${entry.image} (${entry.book ?? "null"}/${entry.chapter ?? "null"}/${entry.verse ?? "null"}): ${mergedReasons.join("; ")}.`;
  addWarning(metadata, finalReason);

  if (!metadata.review_signals_consolidated) metadata.review_signals_consolidated = [];
  metadata.review_signals_consolidated.push({
    image: entry.image,
    book: entry.book ?? null,
    chapter: entry.chapter ?? null,
    verse: entry.verse ?? null,
    merged_reasons: mergedReasons,
    final_reason: finalReason,
  });
}

function upsertVerse(books, booksMap, entry, text, sources, metadata) {
  recordDerivedReviewSignals(metadata, entry);
  const originalText = text;
  const cleaned = cleanEditorialMarkers(text);
  if (cleaned.markers.length) {
    recordEditorialMarkerRemoval(metadata, entry, cleaned.markers, originalText, cleaned.text);
    if (cleaned.sequences.length) recordEditorialUncertaintySequenceRemoval(metadata, entry, cleaned.sequences, originalText, cleaned.text);
    text = cleaned.text;
  }

  const normBook = normalizeBookName(entry.book) || "__UNKNOWN_BOOK__";
  const canonical = canonicalBookName(entry.book, booksMap.__knownByNorm || new Map());
  if (!booksMap.__knownByNorm) booksMap.__knownByNorm = new Map();

  if (entry.book && booksMap.__knownByNorm.has(normBook) && booksMap.__knownByNorm.get(normBook) !== canonical) {
    metadata.warnings.push("Se fusionaron variantes de nombre de libro bajo una clave documental normalizada.");
  }

  if (!booksMap.has(normBook)) {
    const node = { book: canonical, chapters: [] };
    books.push(node);
    booksMap.set(normBook, { node, chapters: new Map() });
    if (entry.book) booksMap.__knownByNorm.set(normBook, canonical);
  }

  const state = booksMap.get(normBook);
  const chapterKey = entry.chapter ?? "__UNKNOWN_CHAPTER__";
  if (!state.chapters.has(chapterKey)) {
    const chapter = { chapter: entry.chapter, verses: [] };
    state.node.chapters.push(chapter);
    state.chapters.set(chapterKey, chapter);
  }
  state.chapters.get(chapterKey).verses.push({ verse: entry.verse, text, sources });
}


function materializeDocument(flatVerses, byConnection, metadata) {
  const books = [];
  const booksMap = new Map();
  const consumedConnection = new Set();
  const absorbedTargetFragments = new Set();
  const absorbedLocalFragments = new Set();

  for (let i = 0; i < flatVerses.length; i += 1) {
    const entry = flatVerses[i];
    const localId = localFragmentId(entry);
    if (absorbedTargetFragments.has(localId) || absorbedLocalFragments.has(localId)) continue;

    const falsePositiveContinuity = nextPageStartsWithNextNumberedVerse(entry, flatVerses);
    if (falsePositiveContinuity) {
      recordFalsePositiveContinuityResolved(metadata, entry, falsePositiveContinuity);
    }

    const nextEntry = flatVerses[i + 1];
    const localColumnContinuity = nextEntry && !absorbedTargetFragments.has(localFragmentId(nextEntry))
      ? assessLocalColumnContinuity(entry, nextEntry)
      : null;
    if (localColumnContinuity) {
      absorbedLocalFragments.add(localFragmentId(nextEntry));
      registerLocalColumnContinuity(metadata, entry, nextEntry, localColumnContinuity);
      const sources = [
        { image: entry.image, position: entry.position || "local_column_fragment_start", section_index: entry.sectionIndex, verse_index: entry.verseIndex },
        { image: nextEntry.image, position: nextEntry.position || "local_column_fragment_continuation", section_index: nextEntry.sectionIndex, verse_index: nextEntry.verseIndex },
      ];
      upsertVerse(books, booksMap, mergeReviewSignalsForLocalContinuity(entry, nextEntry, localColumnContinuity), localColumnContinuity.resolvedText, sources, metadata);
      continue;
    }

    const localFalsePositiveContinuity = nextEntry ? assessLocalFalsePositiveContinuity(entry, nextEntry) : null;
    if (localFalsePositiveContinuity) {
      recordLocalFalsePositiveContinuityResolved(metadata, localFalsePositiveContinuity);
    }

    const c = falsePositiveContinuity || localFalsePositiveContinuity ? null : findContinuityForEntry(entry, byConnection);
    if (c && !consumedConnection.has(connectionKey(c))) {
      const connId = connectionKey(c);
      consumedConnection.add(connId);

      // absorber fragmento de inicio en to_image
      flatVerses.forEach((v) => {
        const isTarget = v.image === c.to_image;
        const isSameRef = verseKey(v.book, v.chapter, v.verse) === verseKey(c.book ?? null, c.chapter ?? null, c.verse ?? null);
        const isInitialFragment = v.verse === null && (v.position === "continues_from_previous_page" || v.position === "fragment_without_visible_number");
        if (isTarget && (isInitialFragment || isSameRef)) {
          absorbedTargetFragments.add(localFragmentId(v));
        }
      });

      const sources = [
        { image: c.from_image, position: "continues_on_next_page" },
        { image: c.to_image, position: "continues_from_previous_page" },
      ];
      upsertVerse(books, booksMap, { ...entry, book: c.book ?? entry.book, chapter: c.chapter ?? entry.chapter, verse: c.verse ?? entry.verse }, c.resolved_text, sources, metadata);

      if (c.requires_manual_review === true || c.confidence === "low") {
        addWarning(metadata, `Continuidad aplicada con revisión pendiente: ${connId}.`);
      }
      continue;
    }

    const localContinuity = nextEntry && !absorbedTargetFragments.has(localFragmentId(nextEntry))
      ? assessLocalContinuity(entry, nextEntry)
      : null;
    if (localContinuity) {
      absorbedLocalFragments.add(localFragmentId(nextEntry));
      registerLocalContinuity(metadata, entry, nextEntry, localContinuity);
      const sources = [
        { image: entry.image, position: entry.position || "local_fragment_start", section_index: entry.sectionIndex, verse_index: entry.verseIndex },
        { image: nextEntry.image, position: nextEntry.position || "local_fragment_continuation", section_index: nextEntry.sectionIndex, verse_index: nextEntry.verseIndex },
      ];
      upsertVerse(books, booksMap, mergeReviewSignalsForLocalContinuity(entry, nextEntry, localContinuity), localContinuity.resolvedText, sources, metadata);
      continue;
    }

    const isUnresolvedPartial = entry.is_partial || entry.position === "continues_on_next_page" || (entry.verse === null && (entry.position === "continues_from_previous_page" || entry.position === "fragment_without_visible_number"));
    if (isUnresolvedPartial && !falsePositiveContinuity && !localFalsePositiveContinuity) {
      addWarning(metadata, `Continuidad no resuelta para fragmento en ${entry.image} (${entry.book ?? "null"}/${entry.chapter ?? "null"}/${entry.verse ?? "null"}).`);
    }

    upsertVerse(books, booksMap, entry, entry.text, [{ image: entry.image, position: entry.position || "complete_on_page" }], metadata);
  }

  const seen = new Set();
  books.forEach((b) => {
    const k = normalizeBookName(b.book) || "__UNKNOWN_BOOK__";
    if (seen.has(k)) addWarning(metadata, "Persisten libros equivalentes tras normalización; revisar fusión documental.");
    seen.add(k);
  });

  return books;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    usage();
    process.exit(1);
  }

  const metadata = {
    generated_from: [],
    continuity_files: [],
    warnings: [],
    requires_manual_review: false,
    editorial_markers_removed: [],
    editorial_uncertainties_filtered: [],
    editorial_uncertainty_sequences_removed: [],
    review_signals_consolidated: [],
    local_documentary_continuities: [],
    local_column_continuities_resolved: [],
    local_false_positive_continuities_resolved: [],
    false_positive_continuities_resolved: [],
  };
  const normalizedInputs = (await Promise.all(args.map(normalizeInputArg))).filter(Boolean);
  const explicitContinuityPaths = normalizedInputs.filter((input) => input.type === "continuity").map((input) => input.path);
  const directPagePaths = normalizedInputs.filter((input) => input.type === "page").map((input) => input.path);
  const expandedRangeInputs = await Promise.all(normalizedInputs.filter((input) => input.type === "range").map(expandRangeInputToPagePaths));
  const rangePagePaths = expandedRangeInputs.flatMap((input) => input.pagePaths);
  const rangeStems = expandedRangeInputs.map((input) => input.rangeStem).filter(Boolean);
  const outputStem = normalizedInputs.length === 1 && rangeStems.length === 1 ? rangeStems[0] : null;
  let pagePaths = [...directPagePaths, ...rangePagePaths];

  if (!pagePaths.length && explicitContinuityPaths.length) {
    const { byConnection } = await loadContinuityConnections(explicitContinuityPaths, metadata);
    const images = new Set();
    for (const c of byConnection.values()) {
      images.add(c.from_image);
      images.add(c.to_image);
    }
    pagePaths = await Promise.all([...images].map((img) => resolveGeneratedJsonPath(PAGES_JSON_DIR, img, pageJsonName(img))));
  }

  const pages = [];
  for (const pagePath of pagePaths) {
    const raw = await fs.readFile(pagePath, "utf8");
    pages.push({ path: pagePath, payload: JSON.parse(raw) });
  }

  metadata.generated_from = pages.map((p) => p.path);
  const pageImages = pages.map((p) => p.payload.image || getImageNameFromPath(p.path));
  const autoContinuityPaths = await discoverContinuityFiles(pageImages);
  const continuityPaths = [...new Set([...explicitContinuityPaths, ...autoContinuityPaths])];

  const { byConnection, usedFiles } = await loadContinuityConnections(continuityPaths, metadata, new Set(pageImages));
  metadata.continuity_files = usedFiles;

  const flatVerses = pages.flatMap((page, idx) => collectPageVerses(page.path, page.payload, idx));
  const books = materializeDocument(flatVerses, byConnection, metadata);

  await fs.mkdir(DOCUMENT_DIR, { recursive: true });
  const outputPath = path.join(DOCUMENT_DIR, buildOutputFileName(pageImages, outputStem));
  await fs.writeFile(outputPath, `${JSON.stringify({ books, metadata }, null, 2)}\n`, "utf8");

  console.log(`Documento generado: ${outputPath}`);
  console.log(`Archivos de continuidad usados: ${metadata.continuity_files.length}`);
  console.log(`Warnings: ${metadata.warnings.length}`);
}

main().catch((error) => {
  console.error("Error construyendo documento:", error.message);
  process.exit(1);
});
