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
const reviewFinalScript = path.join(repoRoot, "src/review-final.js");

async function writePage(cwd, fileName, verses) {
  const pagesDir = path.join(cwd, "output/pages_json");
  await mkdir(pagesDir, { recursive: true });
  const pagePath = path.join(pagesDir, fileName);
  const payload = {
    image: fileName.replace(/\.json$/u, ".jpg"),
    sections: [
      {
        book: "Génesis",
        chapter: 1,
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
  return {
    documentPath,
    document: JSON.parse(await readFile(documentPath, "utf8")),
  };
}

async function runReviewFinal(cwd, documentPath) {
  await execFileAsync(process.execPath, [reviewFinalScript, documentPath], { cwd });
  const stem = path.basename(documentPath, ".json");
  const jsonPath = path.join(cwd, "output/review-final", `${stem}.review-final.json`);
  return JSON.parse(await readFile(jsonPath, "utf8"));
}

test("build-document resolves local documentary continuities with strong structural evidence", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-local-continuity-"));
  const pagePath = await writePage(cwd, "TST_0001.json", [
    { verse: 1, text: "En el prin-", is_partial: true },
    { verse: null, text: "cipio crió Dios los cielos y la tierra.", position: "fragment_without_visible_number" },
    { verse: 2, text: "Y la tierra estaba desordenada." },
  ]);
  const originalPageJson = await readFile(pagePath, "utf8");

  const { documentPath, document } = await runBuildDocument(cwd, "TST_0001");
  const verses = document.books[0].chapters[0].verses;

  assert.equal(verses.length, 2);
  assert.equal(verses[0].verse, 1);
  assert.equal(verses[0].text, "En el principio crió Dios los cielos y la tierra.");
  assert.deepEqual(verses[0].sources, [
    { image: "TST_0001.jpg", position: "local_fragment_start", section_index: 0, verse_index: 0 },
    { image: "TST_0001.jpg", position: "fragment_without_visible_number", section_index: 0, verse_index: 1 },
  ]);
  assert.deepEqual(document.metadata.warnings, []);
  assert.equal(document.metadata.requires_manual_review, false);
  assert.deepEqual(document.metadata.local_documentary_continuities, [
    {
      reference: { book: "Génesis", chapter: 1, verse: 1 },
      fragments: [
        {
          image: "TST_0001.jpg",
          section_index: 0,
          verse_index: 0,
          book: "Génesis",
          chapter: 1,
          verse: 1,
          position: null,
          is_partial: true,
          text: "En el prin-",
        },
        {
          image: "TST_0001.jpg",
          section_index: 0,
          verse_index: 1,
          book: "Génesis",
          chapter: 1,
          verse: null,
          position: "fragment_without_visible_number",
          is_partial: false,
          text: "cipio crió Dios los cielos y la tierra.",
        },
      ],
      result: { book: "Génesis", chapter: 1, verse: 1, text: "En el principio crió Dios los cielos y la tierra." },
      evidence: ["inherited_reference_fragment", "previous_fragment_marker", "next_fragment_marker", "previous_open_ending"],
    },
  ]);

  const review = await runReviewFinal(cwd, documentPath);
  assert.equal(review.requires_manual_review, false);
  assert.deepEqual(review.items, []);
  assert.equal(await readFile(pagePath, "utf8"), originalPageJson);
});

test("build-document keeps ambiguous local fragments separate for manual review", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-local-ambiguous-"));
  await writePage(cwd, "TST_0002.json", [
    { verse: 1, text: "En el principio crió Dios los cielos y la tierra." },
    { verse: null, text: "Texto sin referencia suficiente", position: "fragment_without_visible_number" },
  ]);

  const { document } = await runBuildDocument(cwd, "TST_0002");
  const verses = document.books[0].chapters[0].verses;

  assert.equal(verses.length, 2);
  assert.equal(verses[0].verse, 1);
  assert.equal(verses[1].verse, null);
  assert.equal(verses[1].text, "Texto sin referencia suficiente");
  assert.deepEqual(document.metadata.local_documentary_continuities, []);
  assert.equal(document.metadata.requires_manual_review, true);
  assert.deepEqual(document.metadata.warnings, [
    "Continuidad no resuelta para fragmento en TST_0002.jpg (Génesis/1/null).",
  ]);
});

async function runBuildDocumentForInputs(cwd, inputStems) {
  await execFileAsync(process.execPath, [buildDocumentScript, ...inputStems], { cwd });
  const documentPath = path.join(cwd, "output/document", `${inputStems[0]}__${inputStems[inputStems.length - 1]}.json`);
  return {
    documentPath,
    document: JSON.parse(await readFile(documentPath, "utf8")),
  };
}

async function writeContinuityFile(cwd, fileName, payload) {
  const continuityDir = path.join(cwd, "output/continuity");
  await mkdir(continuityDir, { recursive: true });
  const continuityPath = path.join(continuityDir, fileName);
  await writeFile(continuityPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return continuityPath;
}

test("build-document suppresses a page-continuity false positive when next page starts with the next numbered verse", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-cross-page-false-positive-"));
  const pageOnePath = await writePage(cwd, "TST_0100.json", [
    { verse: 7, text: "Y dijo Faraón a sus siervos,", position: "continues_on_next_page" },
  ]);
  const pageTwoPath = await writePage(cwd, "TST_0101.json", [
    { verse: 8, text: "Entonces habló José." },
  ]);
  const originalPageOneJson = await readFile(pageOnePath, "utf8");
  const originalPageTwoJson = await readFile(pageTwoPath, "utf8");

  const { documentPath, document } = await runBuildDocumentForInputs(cwd, ["TST_0100", "TST_0101"]);
  const verses = document.books[0].chapters[0].verses;

  assert.equal(verses.length, 2);
  assert.equal(verses[0].verse, 7);
  assert.equal(verses[0].text, "Y dijo Faraón a sus siervos,");
  assert.equal(verses[1].verse, 8);
  assert.equal(verses[1].text, "Entonces habló José.");
  assert.deepEqual(document.metadata.warnings, []);
  assert.equal(document.metadata.requires_manual_review, false);
  assert.deepEqual(document.metadata.false_positive_continuities_resolved, [
    {
      image: "TST_0100.jpg",
      book: "Génesis",
      chapter: 1,
      verse: 7,
      position: "continues_on_next_page",
      next_image: "TST_0101.jpg",
      next_book: "Génesis",
      next_chapter: 1,
      next_verse: 8,
      reason: "Continuidad descartada porque la siguiente página inicia con el siguiente versículo numerado.",
    },
  ]);

  const review = await runReviewFinal(cwd, documentPath);
  assert.equal(review.requires_manual_review, false);
  assert.deepEqual(review.items, []);
  assert.equal(await readFile(pageOnePath, "utf8"), originalPageOneJson);
  assert.equal(await readFile(pageTwoPath, "utf8"), originalPageTwoJson);
});

test("build-document does not join false-positive explicit continuity when next page starts with the next numbered verse", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-explicit-cross-page-false-positive-"));
  await writePage(cwd, "TST_0110.json", [
    { verse: 12, text: "Texto del versículo doce,", position: "continues_on_next_page" },
  ]);
  await writePage(cwd, "TST_0111.json", [
    { verse: 13, text: "Texto del versículo trece." },
  ]);
  await writeContinuityFile(cwd, "TST_0110__TST_0111.json", {
    images: ["TST_0110.jpg", "TST_0111.jpg"],
    connections: [
      {
        from_image: "TST_0110.jpg",
        to_image: "TST_0111.jpg",
        book: "Génesis",
        chapter: 1,
        verse: 12,
        resolved_text: "Texto del versículo doce, TEXTO ERRÓNEAMENTE UNIDO",
        confidence: "high",
      },
    ],
  });

  const { document } = await runBuildDocumentForInputs(cwd, ["TST_0110", "TST_0111"]);
  const verses = document.books[0].chapters[0].verses;

  assert.equal(verses.length, 2);
  assert.equal(verses[0].text, "Texto del versículo doce,");
  assert.equal(verses[1].text, "Texto del versículo trece.");
  assert.ok(!verses.some((v) => v.text.includes("ERRÓNEAMENTE")));
  assert.deepEqual(document.metadata.warnings, []);
  assert.equal(document.metadata.false_positive_continuities_resolved.length, 1);
});

test("build-document preserves real continuity warnings when next page starts with an unnumbered fragment", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-cross-page-unnumbered-real-"));
  await writePage(cwd, "TST_0120.json", [
    { verse: 20, text: "Comenzó una frase", position: "continues_on_next_page" },
  ]);
  await writePage(cwd, "TST_0121.json", [
    { verse: null, text: "que sigue sin número visible.", position: "continues_from_previous_page" },
    { verse: 21, text: "Luego empieza otro versículo." },
  ]);

  const { document } = await runBuildDocumentForInputs(cwd, ["TST_0120", "TST_0121"]);

  assert.deepEqual(document.metadata.false_positive_continuities_resolved, []);
  assert.equal(document.metadata.requires_manual_review, true);
  assert.ok(document.metadata.warnings.includes("Continuidad no resuelta para fragmento en TST_0120.jpg (Génesis/1/20)."));
});

test("build-document preserves real continuity warnings when next page continues the same numbered verse", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-cross-page-same-verse-real-"));
  await writePage(cwd, "TST_0130.json", [
    { verse: 30, text: "Texto que continúa", position: "continues_on_next_page" },
  ]);
  await writePage(cwd, "TST_0131.json", [
    { verse: 30, text: "en la página siguiente.", position: "continues_from_previous_page" },
  ]);

  const { document } = await runBuildDocumentForInputs(cwd, ["TST_0130", "TST_0131"]);

  assert.deepEqual(document.metadata.false_positive_continuities_resolved, []);
  assert.equal(document.metadata.requires_manual_review, true);
  assert.ok(document.metadata.warnings.includes("Continuidad no resuelta para fragmento en TST_0130.jpg (Génesis/1/30)."));
});
