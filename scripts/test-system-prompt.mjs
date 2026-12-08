/**
 * Unit checks for the hard-coded auto-tagger system prompt.
 *
 * Run: node --test scripts/test-system-prompt.mjs
 *
 * Loads the TypeScript source directly (Node type stripping) and rewrites the
 * project's `@/` imports so the test does not need a bundler.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const srcRoot = path.join(root, "src") + path.sep;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parentPath = context.parentURL?.startsWith("file:")
      ? fileURLToPath(context.parentURL)
      : "";
    const fromSrc = parentPath.startsWith(srcRoot);

    const rewrite = (abs) => {
      const candidates = [
        `${abs}.ts`,
        `${abs}.tsx`,
        `${abs}.mts`,
        path.join(abs, "index.ts"),
      ];
      const hit = candidates.find((candidate) => fs.existsSync(candidate));
      return hit ? nextResolve(pathToFileURL(hit).href, context) : null;
    };

    if (specifier.startsWith("@/")) {
      const resolved = rewrite(path.join(root, "src", specifier.slice(2)));
      if (resolved) return resolved;
    }
    if (
      fromSrc &&
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier)
    ) {
      const resolved = rewrite(path.resolve(path.dirname(parentPath), specifier));
      if (resolved) return resolved;
    }
    return nextResolve(specifier, context);
  },
});

const { buildSystemPrompt, buildUserPrompt } = await import(
  pathToFileURL(path.join(root, "src/lib/ai/tagging.ts")).href
);

const REMOVED = [
  "Tags are additive:",
  "include ethnicity/appearance, hair, body/breasts",
  "a tag applies if it is clearly shown in at least one frame.",
];

const REQUIRED = [
  "Include ethnicity/appearance, body/breasts, the sex act(s), position, setting, and production style only when clearly visible.",
  "Hair is NOT additive: return exactly one hair colour for the main woman (ignore men's hair) unless multiple women clearly differ; omit hair colour if the head is not visible, the clip is black-and-white or heavily tinted, or the colour is ambiguous.",
  "For a contact sheet, consider all frames; a tag applies only if it is clearly shown for the main subject in at least one frame.",
  "If blowjob, deepthroat, facefucking, cunnilingus, rimming, atm or 69 applies, also include oral.",
  "Act tags describe what is happening in frame; appearance tags are a separate axis. Prefer the most specific act tag but allow co-occurrence. Roughness tags (rough, spanking, hairpulling, choking, facefucking, apocalypse) need visible force. Cum tags (cumshot, facial, creampie, bukkake, titcum) need visible semen.",
];

test("system prompt matches the tagging rules", () => {
  const prompt = buildSystemPrompt({ maxTags: 8, promptNotes: "" });

  for (const phrase of REMOVED) {
    assert.equal(prompt.includes(phrase), false, `removed phrase still present: ${phrase}`);
  }
  for (const phrase of REQUIRED) {
    assert.equal(prompt.includes(phrase), true, `missing rule: ${phrase}`);
  }
  assert.match(prompt, /Return at most 8 tags/);
  assert.equal(prompt.includes("Additional instructions"), false);
  assert.equal(prompt.includes('notes to "possible minor - excluded"'), true);
});

test("promptNotes are appended only when they contain text", () => {
  const blank = buildSystemPrompt({ maxTags: 4, promptNotes: "  \n\t  " });
  assert.equal(blank.includes("Additional instructions"), false);
  assert.match(blank, /Return at most 4 tags/);

  const notes = buildSystemPrompt({
    maxTags: 4,
    promptNotes: "  Prefer close-ups.  ",
  });
  assert.ok(
    notes.endsWith(
      "Additional instructions from the library owner:\nPrefer close-ups."
    )
  );
  assert.equal(notes.includes("Hair is NOT additive"), true);
  assert.match(notes, /Return at most 4 tags/);
});

test("static vocabulary lives in system prompt so per-item user context does not bust KV prefix cache", () => {
  const vocab = [
    { id: 1, name: "blonde", category: "Hair", description: "Blonde hair", aliases: "blond" },
    { id: 2, name: "outdoor", category: "Setting", description: "Outdoors", aliases: "" },
  ];
  const system = buildSystemPrompt({ maxTags: 8, promptNotes: "" }, vocab);
  const user = buildUserPrompt(
    { media_type: "animated" },
    vocab,
    ["blonde"],
    "montage"
  );

  assert.equal(system.includes("ALLOWED TAGS"), true);
  assert.equal(system.includes("- blonde: Blonde hair (aliases: blond)"), true);
  assert.equal(user.includes("ALLOWED TAGS"), false);
  assert.equal(user.includes("Media type: animated clip"), true);
  assert.equal(user.includes("blonde"), true);
});
