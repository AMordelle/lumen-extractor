const EDITORIAL_MARKER_CHAR_CLASS = "¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉*†‡";
const EDITORIAL_MARKER_PATTERN = new RegExp(`[${EDITORIAL_MARKER_CHAR_CLASS}]`, "gu");
const EDITORIAL_MARKER_TEST_PATTERN = new RegExp(`[${EDITORIAL_MARKER_CHAR_CLASS}]`, "u");
const EDITORIAL_UNCERTAINTY_SEQUENCE_PATTERN = new RegExp(
  `(^|\\s)([?¿!¡\\[\\](){}"'“”‘’]*[${EDITORIAL_MARKER_CHAR_CLASS}]+[?¿!¡\\[\\](){}"'“”‘’]*)(?=\\s|[.,;:!?¿¡)]|$)`,
  "gu",
);
const WRAPPED_EDITORIAL_MARKER_PATTERN = new RegExp(
  `([?¿!¡])[${EDITORIAL_MARKER_CHAR_CLASS}]+([?¿!¡])`,
  "gu",
);
const MULTIPLE_SPACES_PATTERN = / {2,}/g;
const EDITORIAL_UNCERTAINTY_WRAPPER_PATTERN = /[\s?¿!¡.,;:()[\]{}<>«»"'“”‘’`´^~_-]/gu;
const EDITORIAL_NOTE_PATTERN = /\b(?:nota|notas|llamada|llamadas|pie|super[ií]ndice|sub[ií]ndice|marcador(?:es)?|signo(?:s)? pequeñ[oa]s?|referencia(?:s)? editorial(?:es)?)\b/iu;
const TEXTUAL_UNCERTAINTY_NOTE_PATTERN = /(?:\b(?:palabra|lectura|letra|texto|n[uú]mero|contenido|continuidad|puntuaci[oó]n|fragmento)\b[^.;,]*\b(?:ilegible|borros[ao]s?|dudos[ao]s?|inciert[ao]s?|ambigu[ao]s?|incomplet[ao]s?|cortad[ao]s?|visible|p[eé]rdida|perdido)\b|\b(?:ilegible|borros[ao]s?|dudos[ao]s?|inciert[ao]s?|ambigu[ao]s?|incomplet[ao]s?|cortad[ao]s?|p[eé]rdida|perdido)\b[^.;,]*\b(?:palabra|lectura|letra|texto|n[uú]mero|contenido|continuidad|puntuaci[oó]n|fragmento)\b|\b(?:p[eé]rdida de contenido|posible p[eé]rdida)\b)/iu;
const EDITORIAL_PHRASE_PATTERN = /\b(?:llamada(?:s)?(?: simple)?(?: de nota(?: al pie)?)?|nota(?:s)?(?: al pie)?|super[ií]ndice(?:s)?(?: de nota(?: al pie)?)?|sub[ií]ndice(?:s)?(?: de nota(?: al pie)?)?|marcador(?:es)? editorial(?:es)?|signo(?:s)? pequeñ[oa]s?(?: editorial(?:es)?)?|referencia(?:s)? editorial(?:es)?|n[uú]mero(?:s)? de nota(?: al pie)?)\b/giu;

function uniqueValues(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim() !== ""))];
}

function hasPendingOpeningInterrogation(text) {
  const lastOpening = text.lastIndexOf("¿");
  if (lastOpening === -1) return false;
  const lastClosing = text.lastIndexOf("?");
  return lastOpening > lastClosing;
}

function cleanedEditorialUncertaintySequence(originalSequence, precedingText) {
  const preservesInterrogation = /\?/u.test(originalSequence) && hasPendingOpeningInterrogation(precedingText);
  return {
    cleaned_sequence: preservesInterrogation ? "?" : "",
    whether_interrogation_was_preserved: preservesInterrogation,
  };
}

export function cleanEditorialMarkers(text) {
  if (typeof text !== "string") return { text, markers: [], sequences: [] };
  const markers = [...text.matchAll(EDITORIAL_MARKER_PATTERN)].map((match) => match[0]);
  if (!markers.length) return { text, markers: [], sequences: [] };

  const sequences = [];
  const withoutEditorialUncertaintySequences = text.replace(
    EDITORIAL_UNCERTAINTY_SEQUENCE_PATTERN,
    (match, leadingSpace, originalSequence, offset) => {
      const sequenceStart = offset + leadingSpace.length;
      const cleanedSequence = cleanedEditorialUncertaintySequence(originalSequence, text.slice(0, sequenceStart));
      sequences.push({ original_sequence: originalSequence, ...cleanedSequence });
      return `${leadingSpace || ""}${cleanedSequence.cleaned_sequence}`;
    },
  );
  const withoutWrappedMarkers = withoutEditorialUncertaintySequences.replace(WRAPPED_EDITORIAL_MARKER_PATTERN, "$1");
  const cleaned = withoutWrappedMarkers
    .replace(EDITORIAL_MARKER_PATTERN, "")
    .replace(/\s+([.,;:!?])/gu, "$1")
    .replace(MULTIPLE_SPACES_PATTERN, " ")
    .trim();
  return { text: cleaned, markers: [...new Set(markers)], sequences };
}

export function isEditorialMarkerOnly(value) {
  if (typeof value !== "string") return false;
  if (!EDITORIAL_MARKER_TEST_PATTERN.test(value)) return false;
  const stripped = value.replace(EDITORIAL_MARKER_PATTERN, "").replace(EDITORIAL_UNCERTAINTY_WRAPPER_PATTERN, "");
  return stripped.length === 0;
}

export function isEditorialReviewNoteOnly(note) {
  if (typeof note !== "string") return false;
  const value = note.trim();
  if (!value) return false;
  if (isEditorialMarkerOnly(value)) return true;
  return EDITORIAL_NOTE_PATTERN.test(value) && !TEXTUAL_UNCERTAINTY_NOTE_PATTERN.test(value);
}

function hasTextualReviewSignal(note) {
  return typeof note === "string" && TEXTUAL_UNCERTAINTY_NOTE_PATTERN.test(note);
}

function removeEditorialPhrases(note) {
  return String(note || "")
    .replace(/\b(?:con|junto a|asociad[ao]s? a|por|debido a|causad[ao]s? por)\s+$/giu, "")
    .replace(EDITORIAL_PHRASE_PATTERN, "")
    .replace(/\b(?:con|junto a|asociad[ao]s? a|por|debido a|causad[ao]s? por)\s*(?=$|[.;,])/giu, "")
    .replace(/\s*(?:;|,)\s*(?:;|,)?/gu, "; ")
    .replace(/\s+\./gu, ".")
    .replace(/\s{2,}/gu, " ")
    .replace(/(?:^\s*[;,.]\s*|\s*[;,.]\s*$)/gu, "")
    .trim();
}

function textualReviewNoteFromMixed(note) {
  const parts = String(note || "").split(/\s*(?:;|,|\by\b)\s*/iu);
  const textualParts = parts.map(removeEditorialPhrases).filter((part) => hasTextualReviewSignal(part));
  if (textualParts.length) return textualParts.join("; ");

  const cleaned = removeEditorialPhrases(note);
  return hasTextualReviewSignal(cleaned) ? cleaned : null;
}

export function isEditorialReviewReasonOnly(reason) {
  if (typeof reason !== "string") return false;
  const detail = reason.includes(":") ? reason.slice(reason.lastIndexOf(":") + 1).trim() : reason.trim();
  return isEditorialMarkerOnly(detail) || isEditorialReviewNoteOnly(detail);
}

export function normalizeTextualUncertainWord(word) {
  if (typeof word !== "string" || word.trim() === "") return null;
  if (isEditorialMarkerOnly(word)) return null;
  if (!EDITORIAL_MARKER_TEST_PATTERN.test(word)) return word.trim();

  const cleaned = cleanEditorialMarkers(word).text.replace(EDITORIAL_UNCERTAINTY_WRAPPER_PATTERN, "").trim();
  return cleaned || word.trim();
}

export function splitVerseReviewSignals({ uncertainWords = [], reviewNotes = [], requiresReview = false } = {}) {
  const editorialUncertainWords = [];
  const textualUncertainWords = [];
  const mixedEditorialUncertainWords = [];
  for (const word of Array.isArray(uncertainWords) ? uncertainWords : []) {
    if (isEditorialMarkerOnly(word)) {
      editorialUncertainWords.push(word);
      continue;
    }

    const normalizedWord = normalizeTextualUncertainWord(word);
    if (normalizedWord) textualUncertainWords.push(normalizedWord);
    if (EDITORIAL_MARKER_TEST_PATTERN.test(word)) mixedEditorialUncertainWords.push(word);
  }

  const editorialReviewNotes = [];
  const textualReviewNotes = [];
  for (const note of Array.isArray(reviewNotes) ? reviewNotes : []) {
    if (isEditorialReviewNoteOnly(note)) {
      editorialReviewNotes.push(note);
      continue;
    }

    if (EDITORIAL_NOTE_PATTERN.test(note) && hasTextualReviewSignal(note)) {
      editorialReviewNotes.push(note);
      const textualNote = textualReviewNoteFromMixed(note);
      if (textualNote) textualReviewNotes.push(textualNote);
      continue;
    }

    textualReviewNotes.push(note);
  }

  const uniqueTextualUncertainWords = uniqueValues(textualUncertainWords);
  const uniqueTextualReviewNotes = uniqueValues(textualReviewNotes);
  const hasEditorialOnlySignals = editorialUncertainWords.length > 0 || editorialReviewNotes.length > 0;
  const hasTextualSignals = uniqueTextualUncertainWords.length > 0 || uniqueTextualReviewNotes.length > 0;
  const requiresReviewForEditorialOnly = requiresReview === true && hasEditorialOnlySignals && !hasTextualSignals;

  return {
    editorialUncertainWords: uniqueValues(editorialUncertainWords),
    textualUncertainWords: uniqueTextualUncertainWords,
    mixedEditorialUncertainWords: uniqueValues(mixedEditorialUncertainWords),
    editorialReviewNotes: uniqueValues(editorialReviewNotes),
    textualReviewNotes: uniqueTextualReviewNotes,
    hasTextualSignals,
    hasEditorialOnlySignals,
    requiresReviewForEditorialOnly,
  };
}
