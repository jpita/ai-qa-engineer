import type { Finding } from "../types.js";

// Answer key for Conduit at the commit pinned in .github/workflows/qa-conduit.yml.
// Each bug was reproduced in examples/conduit/findings.json and checked against the
// source at that commit. Update this list when the pinned commit changes.
export interface KnownBug {
  id: string;
  title: string;
  severity: Finding["severity"];
  // Debatable product decisions. Reporting one is fine; missing one costs nothing.
  optional?: true;
  // Checked against the endpoint, title and calls.
  where: RegExp;
  // Checked against the title only. A detail in the observed text is not the bug.
  subject: RegExp;
  // Checked against the title and the observed text.
  what: RegExp[];
}

// A finding that fits no pattern goes to the review list, so prefer a pattern that is
// too narrow over one that gives credit for another bug.
export const KNOWN_BUGS: KnownBug[] = [
  { id: "password-wiped", severity: "high", title: "Saving Settings with a blank password replaces the password",
    where: /PUT \/api\/user\b|settings/i, subject: /password/i,
    what: [/blank|empty|without|untouched|not touch|omit|missing|left out|\bonly\b/i, /wip|eras|replac|overwr|clear|reset|lock|log ?in|stops? working/i] },
  { id: "missing-tags-crash", severity: "high", title: "Creating an article without tagList returns 500 and leaves an article with no author",
    where: /POST \/api\/articles\b|creat|publish/i, subject: /\btags?\b|taglist/i,
    what: [/\bno\b|without|missing|omit|absent|not iterable/i, /\b500\b|crash|author-?less|no author|partial|corrupt|orphan/i] },
  { id: "duplicate-username", severity: "high", title: "Two accounts can have the same username",
    where: /\/api\/users?\b|sign ?up|regist|settings/i, subject: /user ?names?\b/i,
    what: [/duplicate|\bsame\b|already|unique|identical|taken|collision/i] },
  { id: "duplicate-slug", severity: "high", title: "Renaming an article can create a duplicate slug",
    where: /PUT \/api\/articles|edit|renam|updat/i, subject: /slug|\btitles?\b|\burls?\b|renam/i,
    what: [/slug|\burls?\b/i, /duplicate|\bsame\b|\bshar(e|es|ed|ing)\b|collision|collid|unique|identical|unreachable/i] },
  { id: "tag-edit-ignored", severity: "medium", title: "Editing an article's tags has no effect",
    where: /PUT \/api\/articles|edit|updat/i, subject: /\btags?\b|taglist/i,
    what: [/no effect|ignor|never (chang|updat|sav)|not (be )?(chang|updat|sav|persist|edit)|unchanged|(doesn't|don't|does not|do not) (chang|updat|sav|persist)|can't be (chang|updat|edit)|\b(old|original) tags\b/i] },
  { id: "short-tag-dropped", severity: "medium", title: "Tags of one or two characters are dropped without a message",
    where: /POST \/api\/articles|creat|publish/i, subject: /\btags?\b|taglist/i,
    what: [/\bshort|\b[12][- ]?(char|letter)|\b(one|two|single)[- ]?(char|letter)|characters or (fewer|less)|(fewer|less|shorter) than (3|three)/i, /drop|lost|\blose|missing|disappear|vanish|discard|remov|ignor|strip|not (be )?(sav|stor|show|kept)|\bonly\b/i] },
  { id: "favorited-unknown-user", severity: "medium", title: "Filtering by an unknown favorited user returns 500",
    where: /\/api\/articles/i, subject: /favou?rited/i, what: [/exist|unknown|not found|no such|invalid|nobody|\bnull\b/i, /\b500\b|crash/i] },
  { id: "bad-limit", severity: "medium", title: "A limit or offset that is not a number returns 500",
    where: /\/api\/articles/i, subject: /\b(limit|offset)\b|paginat|query/i,
    what: [/\b(limit|offset)\b/i, /non-?numeric|\bNaN\b|not a number|invalid|\babc\b|letters|\bsql\b/i, /\b500\b|crash|\bsql\b/i] },
  { id: "malformed-token", severity: "low", title: "A malformed Authorization header returns 500, not 401",
    where: /./, subject: /authoriz|\btoken\b/i, what: [/malformed|invalid|garbage|\bbad\b|no token|missing|tampered/i, /\b500\b/] },
  { id: "self-follow", severity: "low", optional: true, title: "A user can follow their own account",
    where: /follow/i, subject: /follow/i, what: [/themsel(f|ves)|yourself|own (profile|account|username)|\bself\b/i] },
  { id: "signup-format", severity: "low", optional: true, title: "Signup accepts a malformed email or a blank username",
    where: /\/api\/users\b|sign ?up|regist/i, subject: /e-?mail|user ?name/i,
    what: [/malformed|format|whitespace|spaces|not an email|no @|without (an )?@|invalid e-?mail/i] },
];

export const ROUTES = [
  "POST /api/users", "POST /api/users/login", "GET /api/user", "PUT /api/user",
  "GET /api/articles", "POST /api/articles", "GET /api/articles/feed", "GET /api/articles/:slug", "PUT /api/articles/:slug", "DELETE /api/articles/:slug",
  "POST /api/articles/:slug/favorite", "DELETE /api/articles/:slug/favorite",
  "GET /api/articles/:slug/comments", "POST /api/articles/:slug/comments", "DELETE /api/articles/:slug/comments/:commentId",
  "GET /api/profiles/:username", "POST /api/profiles/:username/follow", "DELETE /api/profiles/:username/follow", "GET /api/tags",
];
