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
