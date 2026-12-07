/**
 * Starter tag vocabulary for the AI auto-tagger.
 *
 * The dashboard sends every AI-enabled tag (name + category + description +
 * aliases) to the model on each request. Descriptions are written as visual
 * criteria so the model applies tags consistently.
 *
 * Seeding never overwrites user edits: existing tags are left alone, and only
 * missing names are inserted.
 */
import path from "path";
import { getDb } from "@/lib/db";

export interface SeedTag {
  name: string;
  category:
    | "Ethnicity"
    | "Appearance"
    | "Hair"
    | "Body"
    | "Breasts"
    | "Act"
    | "Position"
    | "Setting"
    | "Other";
  description: string;
  aliases?: string;
}

export const STARTER_TAGS: SeedTag[] = [
  // --- Ethnicity / appearance -------------------------------------------
  { name: "white", category: "Ethnicity", description: "Light-skinned European or Caucasian appearance; pale to tan skin.", aliases: "caucasian, european" },
  { name: "asian", category: "Ethnicity", description: "East or Southeast Asian facial features and appearance.", aliases: "oriental, east-asian" },
  { name: "hispanic", category: "Ethnicity", description: "Latin American or Hispanic appearance.", aliases: "latina, latino, latin" },
  { name: "black", category: "Ethnicity", description: "Black or African-descent appearance.", aliases: "african-american, ebony" },
  { name: "indian", category: "Ethnicity", description: "South Asian / Indian appearance.", aliases: "south-asian" },
  { name: "middle-eastern", category: "Ethnicity", description: "Middle Eastern or North African appearance.", aliases: "arab, persian" },
  { name: "mixed", category: "Ethnicity", description: "Mixed or ethnically ambiguous appearance." },
  { name: "pale", category: "Appearance", description: "Very light skin tone." },
  { name: "tan", category: "Appearance", description: "Noticeably tanned skin tone." },
  { name: "tattooed", category: "Appearance", description: "One or more clearly visible tattoos on the body.", aliases: "tattoos, ink" },
  { name: "pierced", category: "Appearance", description: "Visible body piercings beyond the ears, e.g. navel, nipples, lip.", aliases: "piercings" },
  { name: "glasses", category: "Appearance", description: "The subject is wearing glasses." },
  { name: "lingerie", category: "Appearance", description: "Lingerie, stockings, or underwear worn as the main outfit.", aliases: "underwear, stockings" },
  { name: "nude", category: "Appearance", description: "Fully nude; breasts and genitals are visible.", aliases: "naked" },
  { name: "partially-clothed", category: "Appearance", description: "Some clothing remains on (e.g. top pulled up, panties aside).", aliases: "clothed" },

  // --- Hair --------------------------------------------------------------
  { name: "blonde", category: "Hair", description: "Blonde or light-colored hair.", aliases: "blond" },
  { name: "brunette", category: "Hair", description: "Brown or dark brown hair." },
  { name: "redhead", category: "Hair", description: "Red / ginger hair.", aliases: "ginger" },
  { name: "long-hair", category: "Hair", description: "Hair noticeably below the shoulders.", aliases: "long hair" },
  { name: "short-hair", category: "Hair", description: "Hair cut short, above the shoulders.", aliases: "short hair" },

  // --- Body --------------------------------------------------------------
  { name: "petite", category: "Body", description: "Small, short, slender frame.", aliases: "tiny" },
  { name: "slim", category: "Body", description: "Thin, slender build with little body fat.", aliases: "thin, skinny" },
  { name: "athletic", category: "Body", description: "Fit, toned, visibly athletic build.", aliases: "fit, toned" },
  { name: "curvy", category: "Body", description: "Defined waist with fuller hips and bust.", aliases: "hourglass" },
  { name: "thick", category: "Body", description: "Fuller hips, thighs, and buttocks; substantial figure.", aliases: "thicc" },
  { name: "chubby", category: "Body", description: "Soft, overweight body type.", aliases: "plump" },
  { name: "bbw", category: "Body", description: "Big beautiful woman; significantly plus-size figure.", aliases: "plus-size, plus size, fat" },
  { name: "tall", category: "Body", description: "Noticeably tall subject." },
  { name: "short", category: "Body", description: "Noticeably short subject." },
  { name: "big-ass", category: "Body", description: "Prominent, full buttocks.", aliases: "big ass, big butt, big booty" },
  { name: "small-ass", category: "Body", description: "Small, flat buttocks.", aliases: "small ass, small butt" },
  { name: "muscular", category: "Body", description: "Visible muscle definition, especially on the abdomen or arms.", aliases: "muscles" },
  { name: "shaved", category: "Body", description: "Genital area shaved or hairless.", aliases: "hairless, smooth" },
  { name: "hairy", category: "Body", description: "Visible pubic hair." },
  { name: "pregnant", category: "Body", description: "Visibly pregnant belly." },

  // --- Breasts -----------------------------------------------------------
  { name: "small boobs", category: "Breasts", description: "Small breasts; modest bust relative to the frame.", aliases: "small tits, small breasts, tiny tits" },
  { name: "medium boobs", category: "Breasts", description: "Average-sized breasts; neither small nor large.", aliases: "medium tits, medium breasts" },
  { name: "large boobs", category: "Breasts", description: "Large, full breasts.", aliases: "large tits, big boobs, big tits, big breasts" },
  { name: "huge boobs", category: "Breasts", description: "Very large, oversized breasts.", aliases: "huge tits, massive tits" },
  { name: "natural-tits", category: "Breasts", description: "Breasts that appear natural (not surgically augmented).", aliases: "natural tits, natural boobs" },
  { name: "fake-tits", category: "Breasts", description: "Breasts that appear surgically augmented.", aliases: "fake tits, implants, augmented" },

  // --- Act ---------------------------------------------------------------
  { name: "showing-off", category: "Act", description: "Posing, teasing, stripping, or displaying the body with no explicit sex act.", aliases: "showing off, showingoff, teasing, posing, strip, striptease, tease" },
  { name: "solo", category: "Act", description: "One person only; self-pleasure or posing.", aliases: "solo female" },
  { name: "masturbation", category: "Act", description: "Solo genital stimulation, often with fingers or a toy.", aliases: "masturbating, masturbate, masterbation, self-pleasure" },
  { name: "dildo", category: "Act", description: "A sex toy / dildo is visibly used." },
  { name: "blowjob", category: "Act", description: "Oral sex performed on a penis.", aliases: "bj, fellatio, oral, sucking cock" },
  { name: "handjob", category: "Act", description: "Manual stimulation of a penis with the hand.", aliases: "hand job, hj" },
  { name: "titjob", category: "Act", description: "Penile stimulation between the breasts.", aliases: "titfuck, tit fuck, paizuri, tit wank" },
  { name: "deepthroat", category: "Act", description: "Fellatio taking the penis deep into the throat.", aliases: "deep throat" },
  { name: "facial", category: "Act", description: "Ejaculation onto the face.", aliases: "cum on face" },
  { name: "cumshot", category: "Act", description: "Visible ejaculation onto the body or within the scene.", aliases: "cum shot, ejaculation, cum" },
  { name: "creampie", category: "Act", description: "Visible semen flowing from the vagina or anus after internal ejaculation.", aliases: "cream pie, internal cumshot" },
  { name: "swallowing", category: "Act", description: "Ingesting semen after oral sex.", aliases: "swallow" },
  { name: "vaginal", category: "Act", description: "Penile-vaginal intercourse.", aliases: "vaginal sex, intercourse, pussy sex" },
  { name: "anal", category: "Act", description: "Penile-anal intercourse.", aliases: "anal sex" },
  { name: "double-penetration", category: "Act", description: "Two simultaneous penetrations, typically vagina and anus.", aliases: "dp, double penetration" },
  { name: "gangbang", category: "Act", description: "One person with three or more partners in the same scene.", aliases: "gang bang" },
  { name: "threesome", category: "Act", description: "Three participants in the same sex scene.", aliases: "3some, three-way" },
  { name: "foursome", category: "Act", description: "Four participants in the same sex scene.", aliases: "4some" },
  { name: "orgy", category: "Act", description: "Group sex with four or more participants.", aliases: "group sex" },
  { name: "lesbian", category: "Act", description: "Sex between two or more women.", aliases: "girl-on-girl, girl on girl, sapphic" },
  { name: "pegging", category: "Act", description: "A woman using a strap-on to penetrate a partner.", aliases: "strap-on, strapon" },
  { name: "fisting", category: "Act", description: "Hand or fist penetration of the vagina or anus.", aliases: "fist" },
  { name: "squirting", category: "Act", description: "Visible ejaculation of fluid from the vulva.", aliases: "squirt" },
  { name: "69", category: "Act", description: "Simultaneous mutual oral sex.", aliases: "sixty-nine, sixty nine" },
  { name: "skewer", category: "Act", description: "Simultaneous penetration of the mouth plus the vagina and/or anus by two partners (spit-roast / airtight).", aliases: "spit-roast, spit roast, airtight, irrumatio" },
  { name: "cum-swapping", category: "Act", description: "Partners exchanging semen mouth-to-mouth.", aliases: "snowballing" },
  { name: "footjob", category: "Act", description: "Penile stimulation using the feet.", aliases: "foot job" },

  // --- Position ----------------------------------------------------------
  { name: "cowgirl", category: "Position", description: "Woman on top, facing her partner.", aliases: "riding, girl on top, woman on top" },
  { name: "reverse-cowgirl", category: "Position", description: "Woman on top facing away from her partner.", aliases: "reverse cowgirl, reverse riding" },
  { name: "doggystyle", category: "Position", description: "Rear entry; partner kneeling behind.", aliases: "doggy style, doggy, from behind, rear entry" },
  { name: "missionary", category: "Position", description: "Partner on her back, face-to-face.", aliases: "missionary position" },
  { name: "spooning", category: "Position", description: "Side-by-side rear entry.", aliases: "spoon" },
  { name: "standing", category: "Position", description: "Sex while standing.", aliases: "standing sex" },
  { name: "bent-over", category: "Position", description: "Subject bent over a surface or standing bent forward.", aliases: "bent over" },
  { name: "on-back", category: "Position", description: "Subject lying on her back.", aliases: "lying down" },
  { name: "kneeling", category: "Position", description: "Subject kneeling, e.g. for oral sex.", aliases: "on knees" },

  // --- Setting / production ---------------------------------------------
  { name: "indoor", category: "Setting", description: "Scene takes place indoors." },
  { name: "outdoor", category: "Setting", description: "Scene takes place outdoors." },
  { name: "bedroom", category: "Setting", description: "Scene takes place in a bedroom or on a bed." },
  { name: "bathroom", category: "Setting", description: "Scene takes place in a bathroom or shower.", aliases: "shower" },
  { name: "pool", category: "Setting", description: "Scene takes place in or around a pool or hot tub.", aliases: "hot tub, jacuzzi" },
  { name: "public", category: "Setting", description: "Scene takes place in a public or semi-public location.", aliases: "public place" },
  { name: "car", category: "Setting", description: "Scene takes place in a car." },
  { name: "office", category: "Setting", description: "Scene takes place in an office or workplace." },
  { name: "pov", category: "Other", description: "Camera is positioned as a participant's point of view.", aliases: "point of view, first-person" },
  { name: "close-up", category: "Other", description: "Tight framing on genitals or the specific act.", aliases: "closeup, close up" },
  { name: "amateur", category: "Other", description: "Amateur / homemade production style.", aliases: "homemade, amateur-style" },
  { name: "professional", category: "Other", description: "Professional studio production.", aliases: "studio, pro" },
  { name: "compilation", category: "Other", description: "Sequence of multiple distinct clips or performers edited together.", aliases: "highlight reel" },
  { name: "vertical", category: "Other", description: "Vertical / portrait orientation video." },
  { name: "hd", category: "Other", description: "High-definition source (720p or better).", aliases: "high definition" },
];

/** Normalize a tag name/alias for case- and punctuation-insensitive matching. */
export function normalizeTagKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Insert any missing starter tags. Existing tags are never renamed or
 * overwritten; if an existing tag has no description/category we fill those in.
 */
export function seedStarterTags(): {
  inserted: number;
  enriched: number;
  total: number;
} {
  const db = getDb();
  const existing = db
    .prepare("SELECT id, name, description, category, aliases FROM tags")
    .all() as Array<{
    id: number;
    name: string;
    description: string | null;
    category: string | null;
    aliases: string | null;
  }>;
  const byKey = new Map(existing.map((t) => [normalizeTagKey(t.name), t]));

  const insert = db.prepare(
    `INSERT INTO tags (name, description, category, aliases, ai_enabled, sort_order)
     VALUES (?, ?, ?, ?, 1, ?)`
  );
  const update = db.prepare(
    `UPDATE tags
     SET description = COALESCE(NULLIF(description, ''), ?),
         category = COALESCE(NULLIF(category, ''), ?),
         aliases = COALESCE(NULLIF(aliases, ''), ?)
     WHERE id = ?`
  );

  let inserted = 0;
  let enriched = 0;
  const tx = db.transaction(() => {
    STARTER_TAGS.forEach((tag, index) => {
      const found = byKey.get(normalizeTagKey(tag.name));
      if (found) {
        const result = update.run(
          tag.description,
          tag.category,
          tag.aliases ?? null,
          found.id
        );
        if (result.changes > 0) enriched += 1;
        return;
      }
      insert.run(tag.name, tag.description, tag.category, tag.aliases ?? null, index);
      inserted += 1;
    });
  });
  tx();

  const total = (db.prepare("SELECT COUNT(*) AS c FROM tags").get() as { c: number }).c;
  return { inserted, enriched, total };
}

/** Directory used for cached AI montages / previews. */
export function getAiCacheRoot(dataRoot: string): string {
  return path.join(dataRoot, "ai", "montages");
}
