import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import test from "node:test";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..");
const buildDocumentScript = path.join(repoRoot, "src/build-document.js");

async function writePage(cwd, fileName, verses, chapter = 40) {
  const pagesDir = path.join(cwd, "output/pages_json");
  await mkdir(pagesDir, { recursive: true });
  const pagePath = path.join(pagesDir, fileName);
  const payload = {
    image: fileName.replace(/\.json$/u, ".jpg"),
    sections: [
      {
        book: "Génesis",
        chapter,
        verses,
      },
    ],
  };
  await writeFile(pagePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return pagePath;
}

async function runBuildDocument(cwd, inputStem) {
  await execFileAsync(process.execPath, [buildDocumentScript, inputStem], { cwd });
  const documentPath = path.join(cwd, "output/document", `${inputStem}__${inputStem}.json`);
  return JSON.parse(await readFile(documentPath, "utf8"));
}

test("build-document removes editorial footnote markers only in derived document output", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-build-document-"));
  const pagePath = await writePage(cwd, "TST_0001.json", [
    { verse: 8, text: "interpretacion ?²? referidme" },
    { verse: 9, text: "palabra† siguiente" },
    { verse: 10, text: "100 años" },
    { verse: 11, text: "yerba ?³?." },
    { verse: 12, text: "¿Qué has visto?" },
    { verse: 13, text: "¿Qué has ?¹? visto" },
  ]);
  const originalPageJson = await readFile(pagePath, "utf8");

  const document = await runBuildDocument(cwd, "TST_0001");
  const verses = document.books[0].chapters[0].verses;

  assert.equal(verses[0].text, "interpretacion referidme");
  assert.equal(verses[1].text, "palabra siguiente");
  assert.equal(verses[2].text, "100 años");
  assert.equal(verses[3].text, "yerba.");
  assert.equal(verses[4].text, "¿Qué has visto?");
  assert.equal(verses[5].text, "¿Qué has? visto");
  assert.equal(await readFile(pagePath, "utf8"), originalPageJson);

  assert.deepEqual(document.metadata.editorial_markers_removed, [
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 8,
      markers: ["²"],
      original_text: "interpretacion ?²? referidme",
      cleaned_text: "interpretacion referidme",
    },
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 9,
      markers: ["†"],
      original_text: "palabra† siguiente",
      cleaned_text: "palabra siguiente",
    },
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 11,
      markers: ["³"],
      original_text: "yerba ?³?.",
      cleaned_text: "yerba.",
    },
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 13,
      markers: ["¹"],
      original_text: "¿Qué has ?¹? visto",
      cleaned_text: "¿Qué has? visto",
    },
  ]);
  assert.deepEqual(document.metadata.editorial_uncertainty_sequences_removed, [
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 8,
      original_sequence: "?²?",
      cleaned_sequence: "",
      original_text: "interpretacion ?²? referidme",
      cleaned_text: "interpretacion referidme",
      reason: "Secuencia visual de incertidumbre editorial eliminada del texto derivado.",
      whether_interrogation_was_preserved: false,
    },
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 11,
      original_sequence: "?³?",
      cleaned_sequence: "",
      original_text: "yerba ?³?.",
      cleaned_text: "yerba.",
      reason: "Secuencia visual de incertidumbre editorial eliminada del texto derivado.",
      whether_interrogation_was_preserved: false,
    },
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 13,
      original_sequence: "?¹?",
      cleaned_sequence: "?",
      original_text: "¿Qué has ?¹? visto",
      cleaned_text: "¿Qué has? visto",
      reason: "Marcador editorial eliminado preservando cierre interrogativo real.",
      whether_interrogation_was_preserved: true,
    },
  ]);
  assert.equal(document.metadata.requires_manual_review, false);
});

async function runReviewFinal(cwd, documentStem) {
  const reviewFinalScript = path.join(repoRoot, "src/review-final.js");
  const documentPath = path.join(cwd, "output/document", `${documentStem}.json`);
  await execFileAsync(process.execPath, [reviewFinalScript, documentPath], { cwd });
  const reviewPath = path.join(cwd, "output/review-final", `${documentStem}.review-final.json`);
  return JSON.parse(await readFile(reviewPath, "utf8"));
}

test("build-document filters editorial-only uncertainties but preserves textual uncertainty review", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-build-document-pr19-"));
  await writePage(cwd, "PR19_0001.json", [
    {
      verse: 1,
      text: "Texto ?¹? limpio",
      uncertain_words: ["?¹?"],
      requires_review: true,
      review_notes: ["llamada de nota al pie pequeña"],
    },
    {
      verse: 2,
      text: "Texto con subíndice₃ limpio",
      uncertain_words: ["₃"],
      requires_review: true,
      review_notes: ["subíndice numérico editorial"],
    },
    {
      verse: 3,
      text: "Palabra dudosa",
      uncertain_words: ["dudosa"],
      requires_review: true,
      review_notes: ["palabra borrosa"],
    },
    {
      verse: 4,
      text: "Palabra mixta† dudosa",
      uncertain_words: ["dudosa†"],
      requires_review: true,
      review_notes: [],
    },
    {
      verse: 5,
      text: "Palabra con duda mixta",
      uncertain_words: [],
      requires_review: true,
      review_notes: ["palabra borrosa con superíndice de nota al pie"],
    },
  ]);

  const document = await runBuildDocument(cwd, "PR19_0001");
  const documentStem = "PR19_0001__PR19_0001";
  const review = await runReviewFinal(cwd, documentStem);
  const uncertainItems = review.items.filter((item) => item.type === "uncertain_word");

  assert.equal(document.books[0].chapters[0].verses[0].text, "Texto limpio");
  assert.equal(document.books[0].chapters[0].verses[1].text, "Texto con subíndice limpio");
  assert.deepEqual(
    document.metadata.editorial_uncertainties_filtered.map((item) => item.original_uncertain_word),
    ["?¹?", null, "₃", null, "dudosa†", null],
  );
  assert.ok(document.metadata.editorial_uncertainties_filtered.every((item) => item.reason.includes("editorial")));
  assert.equal(document.metadata.requires_manual_review, true);
  assert.equal(review.requires_manual_review, true);
  assert.equal(uncertainItems.length, 3);
  assert.ok(!uncertainItems.some((item) => item.verse === 1));
  assert.ok(!uncertainItems.some((item) => item.verse === 2));
  assert.ok(uncertainItems.some((item) => item.verse === 3 && item.reason.includes("dudosa")));
  assert.ok(uncertainItems.some((item) => item.verse === 3 && item.reason.includes("palabra borrosa")));
  assert.ok(uncertainItems.some((item) => item.verse === 4 && item.reason.includes("dudosa")));
  assert.ok(!uncertainItems.some((item) => item.verse === 4 && item.reason.includes("†")));
  assert.ok(uncertainItems.some((item) => item.verse === 5 && item.reason.includes("palabra borrosa")));
  assert.ok(!uncertainItems.some((item) => item.verse === 5 && item.reason.includes("superíndice")));
  assert.equal(document.metadata.review_signals_consolidated.length, 3);
});

test("editorial-only uncertainty signals do not activate final manual review", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-build-document-pr19-clean-"));
  await writePage(cwd, "PR19_0002.json", [
    {
      verse: 1,
      text: "Texto ?⁴? sin duda textual",
      uncertain_words: ["?⁴?"],
      requires_review: true,
      review_notes: ["llamada simple de nota"],
    },
    {
      verse: 3,
      text: "Las vacas subían limpias",
      uncertain_words: [],
      requires_review: true,
      review_notes: ["palabra con superíndice de nota al pie"],
    },
    {
      verse: 4,
      text: "Otra línea limpia",
      uncertain_words: [],
      requires_review: true,
      review_notes: ["número de nota al pie"],
    },
  ], 41);

  const document = await runBuildDocument(cwd, "PR19_0002");
  const review = await runReviewFinal(cwd, "PR19_0002__PR19_0002");

  assert.equal(document.metadata.requires_manual_review, false);
  assert.equal(review.requires_manual_review, false);
  assert.deepEqual(review.items, []);
  assert.equal(document.metadata.editorial_uncertainties_filtered.length, 4);
  assert.deepEqual(document.metadata.review_signals_consolidated, []);
  assert.ok(document.metadata.editorial_uncertainties_filtered.some((item) => item.chapter === 41 && item.verse === 3 && item.reason.includes("superíndice")));
  assert.ok(document.metadata.editorial_uncertainties_filtered.some((item) => item.chapter === 41 && item.verse === 4 && item.reason.includes("número de nota")));
});
