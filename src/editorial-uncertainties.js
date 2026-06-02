const EDITORIAL_MARKER_CHAR_CLASS = "¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉*†‡";
const EDITORIAL_MARKER_PATTERN = new RegExp(`[${EDITORIAL_MARKER_CHAR_CLASS}]`, "gu");
const EDITORIAL_MARKER_TEST_PATTERN = new RegExp(`[${EDITORIAL_MARKER_CHAR_CLASS}]`, "u");
const STANDALONE_EDITORIAL_MARKER_TOKEN_PATTERN = new RegExp(
  `(^|\\s)[?¿!¡\\[\\](){}"'“”‘’]*[${EDITORIAL_MARKER_CHAR_CLASS}]+[?¿!¡\\[\\](){}"'“”‘’]*(?=\\s|$)`,
  "gu",
);
const WRAPPED_EDITORIAL_MARKER_PATTERN = new RegExp(
  `([?¿!¡])[${EDITORIAL_MARKER_CHAR_CLASS}]+([?¿!¡])`,
  "gu",
);
const MULTIPLE_SPACES_PATTERN = / {2,}/g;
const EDITORIAL_UNCERTAINTY_WRAPPER_PATTERN = /[\s?¿!¡.,;:()[\]{}<>«»"'“”‘’`´^~_-]/gu;
const EDITORIAL_NOTE_PATTERN = /\b(?:nota|notas|llamada|llamadas|pie|super[ií]ndice|sub[ií]ndice|marcador(?:es)?|signo(?:s)? pequeñ[oa]s?|referencia(?:s)? editorial(?:es)?)\b/iu;
const TEXTUAL_UNCERTAINTY_NOTE_PATTERN = /\b(?:palabra|texto|lectura|letra|ilegible|borros[ao]s?|dudos[ao]s?|inciert[ao]s?|ambigu[ao]s?|incomplet[ao]s?|cortad[ao]s?)\b/iu;

export function cleanEditorialMarkers(text) {
  if (typeof text !== "string") return { text, markers: [] };
  const markers = [...text.matchAll(EDITORIAL_MARKER_PATTERN)].map((match) => match[0]);
  if (!markers.length) return { text, markers: [] };

  const withoutStandaloneTokens = text.replace(STANDALONE_EDITORIAL_MARKER_TOKEN_PATTERN, (match, leadingSpace) => leadingSpace || "");
  const withoutWrappedMarkers = withoutStandaloneTokens.replace(WRAPPED_EDITORIAL_MARKER_PATTERN, "$1");
  const cleaned = withoutWrappedMarkers.replace(EDITORIAL_MARKER_PATTERN, "").replace(MULTIPLE_SPACES_PATTERN, " ").trim();
  return { text: cleaned, markers: [...new Set(markers)] };
}

export function isEditorialMarkerOnly(value) {
  if (typeof value !== "string") return false;
  if (!EDITORIAL_MARKER_TEST_PATTERN.test(value)) return false;
  const stripped = value.replace(EDITORIAL_MARKER_PATTERN, "").replace(EDITORIAL_UNCERTAINTY_WRAPPER_PATTERN, "");
  return stripped.length === 0;
}

export function isEditorialReviewNoteOnly(note) {
  if (typeof note !== "string") return false;
  return EDITORIAL_NOTE_PATTERN.test(note) && !TEXTUAL_UNCERTAINTY_NOTE_PATTERN.test(note);
}

export function splitVerseReviewSignals({ uncertainWords = [], reviewNotes = [], requiresReview = false } = {}) {
  const editorialUncertainWords = [];
  const textualUncertainWords = [];
  for (const word of Array.isArray(uncertainWords) ? uncertainWords : []) {
    if (isEditorialMarkerOnly(word)) editorialUncertainWords.push(word);
    else textualUncertainWords.push(word);
  }

  const editorialReviewNotes = [];
  const textualReviewNotes = [];
  for (const note of Array.isArray(reviewNotes) ? reviewNotes : []) {
    if (isEditorialReviewNoteOnly(note)) editorialReviewNotes.push(note);
    else textualReviewNotes.push(note);
  }

  const hasEditorialOnlySignals = editorialUncertainWords.length > 0 || editorialReviewNotes.length > 0;
  const hasTextualSignals = textualUncertainWords.length > 0 || textualReviewNotes.length > 0;
  const requiresReviewForEditorialOnly = requiresReview === true && hasEditorialOnlySignals && !hasTextualSignals;

  return {
    editorialUncertainWords,
    textualUncertainWords,
    editorialReviewNotes,
    textualReviewNotes,
    hasTextualSignals,
    hasEditorialOnlySignals,
    requiresReviewForEditorialOnly,
  };
}
