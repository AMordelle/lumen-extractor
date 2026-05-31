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

async function writePage(cwd, fileName, verses) {
  const pagesDir = path.join(cwd, "output/pages_json");
  await mkdir(pagesDir, { recursive: true });
  const pagePath = path.join(pagesDir, fileName);
  const payload = {
    image: fileName.replace(/\.json$/u, ".jpg"),
    sections: [
      {
        book: "Génesis",
        chapter: 40,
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
    { verse: 8, text: "interpretacion ?² referidme" },
    { verse: 9, text: "palabra† siguiente" },
    { verse: 10, text: "100 años" },
  ]);
  const originalPageJson = await readFile(pagePath, "utf8");

  const document = await runBuildDocument(cwd, "TST_0001");
  const verses = document.books[0].chapters[0].verses;

  assert.equal(verses[0].text, "interpretacion ? referidme");
  assert.equal(verses[1].text, "palabra siguiente");
  assert.equal(verses[2].text, "100 años");
  assert.equal(await readFile(pagePath, "utf8"), originalPageJson);

  assert.deepEqual(document.metadata.editorial_markers_removed, [
    {
      image: "TST_0001.jpg",
      book: "Génesis",
      chapter: 40,
      verse: 8,
      markers: ["²"],
      original_text: "interpretacion ?² referidme",
      cleaned_text: "interpretacion ? referidme",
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
  ]);
  assert.equal(document.metadata.requires_manual_review, false);
});
