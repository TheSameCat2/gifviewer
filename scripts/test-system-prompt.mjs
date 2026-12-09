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

const { buildSystemPrompt, buildUserPrompt, parseModelResponse } = await import(
  pathToFileURL(path.join(root, "src/lib/ai/tagging.ts")).href
);

const RESPONSE_EXAMPLE =
  '{"people":{"women":0,"men":0},"position":"on back | on top | bent over | side | standing | none | unclear","acts":"one short list of what is physically happening","tags":[{"name":"<exact allowed tag>","confidence":0.0}],"notes":"one short sentence"}';

const FILL_SCENE =
  "Fill people, position and acts before choosing tags. Count partly visible people. Tags must agree with these fields.";

const REMOVED = [
  "Tags are additive:",
  "include ethnicity/appearance, hair, body/breasts",
  "Include ethnicity/appearance",
  "a tag applies if it is clearly shown in at least one frame.",
];

const REQUIRED = [
  RESPONSE_EXAMPLE,
  FILL_SCENE,
  "Include appearance, body/breasts, the sex act(s), position, setting, and production style only when clearly visible.",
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

  const exampleAt = prompt.indexOf(RESPONSE_EXAMPLE);
  const fillAt = prompt.indexOf(FILL_SCENE);
  const rulesAt = prompt.indexOf("\nRules:");
  assert.ok(exampleAt > 0, "response example missing");
  assert.ok(exampleAt < fillAt, "scene instruction must follow the JSON example");
  assert.ok(fillAt < rulesAt, "scene instruction must stay in the response-format section");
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

  const vocabHeader = "ALLOWED TAGS (canonical name: description (aliases)):";
  assert.equal(system.includes(vocabHeader), true);
  assert.equal(system.includes("- blonde: Blonde hair (aliases: blond)"), true);
  assert.ok(system.indexOf(RESPONSE_EXAMPLE) < system.indexOf(vocabHeader));
  assert.ok(system.indexOf(FILL_SCENE) < system.indexOf(vocabHeader));
  assert.equal(user.includes("ALLOWED TAGS"), false);
  assert.equal(user.includes(vocabHeader), false);
  assert.equal(user.includes(RESPONSE_EXAMPLE), false);
  assert.equal(user.includes(FILL_SCENE), false);
  assert.equal(user.includes("Media type: animated clip"), true);
  assert.equal(user.includes("blonde"), true);

  const withNotes = buildSystemPrompt(
    { maxTags: 8, promptNotes: "Prefer close-ups." },
    vocab
  );
  assert.ok(withNotes.indexOf(RESPONSE_EXAMPLE) < withNotes.indexOf("Additional instructions"));
  assert.ok(withNotes.indexOf("Additional instructions") < withNotes.indexOf(vocabHeader));
});

test("parseModelResponse stores people, position, and acts when present", () => {
  const raw = JSON.stringify({
    people: { women: 1, men: 1 },
    position: "on back",
    acts: "vaginal sex, kissing",
    tags: [{ name: "missionary", confidence: 0.91 }],
    notes: "Two people, face to face.",
  });
  const parsed = parseModelResponse(raw);
  assert.deepEqual(parsed.people, { women: 1, men: 1 });
  assert.equal(parsed.position, "on back");
  assert.equal(parsed.acts, "vaginal sex, kissing");
  assert.deepEqual(parsed.suggestions, [{ name: "missionary", confidence: 0.91 }]);
  assert.equal(parsed.notes, "Two people, face to face.");

  const coerced = parseModelResponse(
    '{"people":{"women":"2","men":0},"position":" bent over ","acts":"  from behind  ","tags":[{"name":"doggy","confidence":"0.8"}]}'
  );
  assert.deepEqual(coerced.people, { women: 2, men: 0 });
  assert.equal(coerced.position, "bent over");
  assert.equal(coerced.acts, "from behind");
  assert.deepEqual(coerced.suggestions, [{ name: "doggy", confidence: 0.8 }]);
  assert.equal(coerced.notes, null);
});

test("parseModelResponse works when people, position, and acts are omitted", () => {
  const parsed = parseModelResponse(
    '{"tags":[{"name":"oral","confidence":0.8}],"notes":"close-up"}'
  );
  assert.equal(parsed.people, null);
  assert.equal(parsed.position, null);
  assert.equal(parsed.acts, null);
  assert.deepEqual(parsed.suggestions, [{ name: "oral", confidence: 0.8 }]);
  assert.equal(parsed.notes, "close-up");

  const emptyTags = parseModelResponse('{"tags":[],"notes":"possible minor - excluded"}');
  assert.equal(emptyTags.people, null);
  assert.equal(emptyTags.position, null);
  assert.equal(emptyTags.acts, null);
  assert.deepEqual(emptyTags.suggestions, []);
  assert.equal(emptyTags.notes, "possible minor - excluded");
});

test("parseModelResponse ignores unusable scene fields and still reads tags", () => {
  const parsed = parseModelResponse(
    '{"people":"two","position":12,"acts":["kissing"],"tags":[{"name":"kissing","confidence":0.7}],"notes":"ok"}'
  );
  assert.equal(parsed.people, null);
  assert.equal(parsed.position, null);
  assert.equal(parsed.acts, null);
  assert.deepEqual(parsed.suggestions, [{ name: "kissing", confidence: 0.7 }]);
  assert.equal(parsed.notes, "ok");

  const partial = parseModelResponse(
    '{"people":{"women":1},"position":"","acts":"   ","tags":["oral"],"notes":"partial"}'
  );
  assert.equal(partial.people, null);
  assert.equal(partial.position, null);
  assert.equal(partial.acts, null);
  assert.deepEqual(partial.suggestions, [{ name: "oral", confidence: 0.7 }]);
  assert.equal(partial.notes, "partial");
});
