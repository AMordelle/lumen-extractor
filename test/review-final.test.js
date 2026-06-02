import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import test from "node:test";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..");
const reviewFinalScript = path.join(repoRoot, "src/review-final.js");

async function writeDocument(cwd, stem, document) {
  const documentDir = path.join(cwd, "output/document");
  await mkdir(documentDir, { recursive: true });
  const documentPath = path.join(documentDir, `${stem}.json`);
  await writeFile(documentPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  return documentPath;
}

async function runReviewFinal(cwd, documentPath) {
  await execFileAsync(process.execPath, [reviewFinalScript, documentPath], { cwd });
  const stem = path.basename(documentPath, ".json");
  const jsonPath = path.join(cwd, "output/review-final", `${stem}.review-final.json`);
  const mdPath = path.join(cwd, "output/review-final", `${stem}.review-final.md`);
  return {
    jsonPath,
    mdPath,
    json: JSON.parse(await readFile(jsonPath, "utf8")),
    markdown: await readFile(mdPath, "utf8"),
  };
}

test("review-final reports only issues that survive in the assembled document", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-review-final-"));
  const documentPath = await writeDocument(cwd, "AI156_0018__AI156_0073", {
    books: [
      {
        book: "Génesis",
        chapters: [
          {
            chapter: 40,
            verses: [
              {
                verse: 8,
                text: "Y ellos le respondieron: Hemos tenido un sueño ??",
                sources: [{ image: "AI156_0018.jpg", position: "complete_on_page" }],
              },
              {
                verse: 9,
                text: "Texto limpio reconstruido",
                sources: [
                  { image: "AI156_0018.jpg", position: "continues_on_next_page" },
                  { image: "AI156_0019.jpg", position: "continues_from_previous_page" },
                ],
              },
            ],
          },
        ],
      },
      {
        book: null,
        chapters: [
          {
            chapter: null,
            verses: [
              {
                verse: null,
                text: "Fragmento sin referencia final",
                sources: [{ image: "AI156_0020.jpg", position: "fragment_without_visible_number" }],
              },
            ],
          },
        ],
      },
    ],
    metadata: {
      warnings: [
        "Continuidad contradictoria para AI156_0018.jpg|AI156_0019.jpg|genesis|40|8.",
        "Continuidad no resuelta para fragmento en AI156_0020.jpg (null/null/null).",
      ],
      requires_manual_review: true,
      editorial_markers_removed: [
        {
          image: "AI156_0019.jpg",
          book: "Génesis",
          chapter: 40,
          verse: 9,
          markers: ["†"],
          original_text: "Texto† limpio reconstruido",
          cleaned_text: "Texto limpio reconstruido",
        },
      ],
    },
  });

  const result = await runReviewFinal(cwd, documentPath);

  assert.equal(result.json.document, "AI156_0018__AI156_0073");
  assert.equal(result.json.requires_manual_review, true);
  assert.deepEqual(result.json.items.map((item) => item.type), [
    "continuity_contradiction",
    "continuity_unresolved",
    "uncertain_word",
    "structural_warning",
  ]);
  assert.equal(result.json.items[0].text, "Y ellos le respondieron: Hemos tenido un sueño ??");
  assert.equal(result.json.items[1].text, "Fragmento sin referencia final");
  assert.ok(!result.json.items.some((item) => item.reason.includes("editorial_markers_removed")));
  assert.match(result.markdown, /# Revisión final/u);
  assert.match(result.markdown, /Génesis 40:8/u);
});

test("review-final creates an empty official view for clean documents", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-review-final-clean-"));
  const documentPath = await writeDocument(cwd, "TST_0001__TST_0001", {
    books: [
      {
        book: "Génesis",
        chapters: [
          {
            chapter: 1,
            verses: [
              {
                verse: 1,
                text: "En el principio crió Dios los cielos y la tierra.",
                sources: [{ image: "TST_0001.jpg", position: "complete_on_page" }],
              },
            ],
          },
        ],
      },
    ],
    metadata: { warnings: [], requires_manual_review: false },
  });

  const result = await runReviewFinal(cwd, documentPath);

  assert.equal(result.json.requires_manual_review, false);
  assert.equal(result.json.metadata.total_items, 0);
  assert.deepEqual(result.json.items, []);
  assert.match(result.markdown, /No se detectaron problemas pendientes/u);
  await access(result.jsonPath);
  await access(result.mdPath);
});

test("review-final consolidates duplicate textual signals and filters residual editorial reasons", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-review-final-pr19-fix-"));
  const documentPath = await writeDocument(cwd, "PR19_FIX", {
    books: [
      {
        book: "Génesis",
        chapters: [
          {
            chapter: 2,
            verses: [
              {
                verse: 1,
                text: "Palabra dudosa",
                sources: [{ image: "PR19_FIX.jpg", position: "complete_on_page" }],
              },
              {
                verse: 2,
                text: "Texto limpio",
                sources: [{ image: "PR19_FIX.jpg", position: "complete_on_page" }],
              },
            ],
          },
        ],
      },
    ],
    metadata: {
      warnings: [
        "Palabras inciertas detectadas en PR19_FIX.jpg (Génesis/2/1): dudosa.",
        "Nota de revisión en PR19_FIX.jpg (Génesis/2/1): palabra borrosa",
        "Nota de revisión en PR19_FIX.jpg (Génesis/2/2): llamada de nota al pie pequeña",
        "Palabras inciertas detectadas en PR19_FIX.jpg (Génesis/2/2): ?¹?.",
      ],
      requires_manual_review: true,
      editorial_uncertainties_filtered: [],
      review_signals_consolidated: [],
    },
  });

  const result = await runReviewFinal(cwd, documentPath);
  const uncertainItems = result.json.items.filter((item) => item.type === "uncertain_word");

  assert.equal(result.json.metadata.total_items, 1);
  assert.equal(uncertainItems.length, 1);
  assert.equal(uncertainItems[0].book, "Génesis");
  assert.equal(uncertainItems[0].chapter, 2);
  assert.equal(uncertainItems[0].verse, 1);
  assert.equal(uncertainItems[0].image, "PR19_FIX.jpg");
  assert.match(uncertainItems[0].reason, /dudosa/u);
  assert.match(uncertainItems[0].reason, /palabra borrosa/u);
  assert.ok(!result.json.items.some((item) => item.verse === 2));
  assert.equal(result.json.metadata.review_signals_consolidated.length, 1);
  assert.equal(result.json.metadata.editorial_uncertainties_filtered.length, 2);
});


test("review-final does not merge distinct unreferenced empty-text warnings", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lumen-review-final-unreferenced-"));
  const documentPath = await writeDocument(cwd, "PR19_UNREFERENCED", {
    books: [
      {
        book: "Génesis",
        chapters: [
          {
            chapter: 3,
            verses: [
              {
                verse: 1,
                text: "Texto sin señales finales",
                sources: [{ image: "PR19_UNREFERENCED.jpg", position: "complete_on_page" }],
              },
            ],
          },
        ],
      },
    ],
    metadata: {
      warnings: [
        "Revisión manual requerida por validación externa A.",
        "Revisión manual requerida por validación externa B.",
        "Nota de revisión en PR19_UNREFERENCED.jpg (Génesis/3/1): signo pequeño editorial",
      ],
      requires_manual_review: true,
      editorial_uncertainties_filtered: [],
      review_signals_consolidated: [],
    },
  });

  const result = await runReviewFinal(cwd, documentPath);

  assert.equal(result.json.metadata.total_items, 2);
  assert.deepEqual(result.json.items.map((item) => item.reason), [
    "Revisión manual requerida por validación externa A.",
    "Revisión manual requerida por validación externa B.",
  ]);
  assert.ok(result.json.items.every((item) => item.book === null && item.chapter === null && item.verse === null));
  assert.equal(result.json.metadata.editorial_uncertainties_filtered.length, 1);
  assert.equal(result.json.metadata.editorial_uncertainties_filtered[0].image, "PR19_UNREFERENCED.jpg");
});
