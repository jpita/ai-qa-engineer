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
  where: RegExp;
  what: RegExp[];
}

export const KNOWN_BUGS: KnownBug[] = [
  { id: "password-wiped", severity: "high", title: "Saving Settings with a blank password replaces the password",
    where: /PUT \/api\/user\b|settings/i, what: [/password/i, /blank|empty|without|untouched|not touch|omit|missing|left out/i] },
  { id: "missing-tags-crash", severity: "high", title: "Creating an article without tagList returns 500 and leaves an article with no author",
    where: /POST \/api\/articles\b|creat|publish/i, what: [/\btags?\b|taglist/i, /\bno\b|without|missing|omit|absent|not iterable/i, /\b500\b|crash|author-?less|no author|partial|corrupt|orphan/i] },
  { id: "duplicate-username", severity: "high", title: "Two accounts can have the same username",
    where: /\/api\/users?\b|sign ?up|regist|settings/i, what: [/user ?names?\b/i, /duplicate|\bsame\b|already|unique|identical|taken|collision/i] },
  { id: "duplicate-slug", severity: "high", title: "Renaming an article can create a duplicate slug",
    where: /PUT \/api\/articles|edit|renam|updat/i, what: [/slug|\btitles?\b/i, /duplicate|\bsame\b|collision|collid|unique|identical|unreachable/i] },
  { id: "tag-edit-ignored", severity: "medium", title: "Editing an article's tags has no effect",
    where: /PUT \/api\/articles|edit|updat/i, what: [/\btags?\b|taglist/i, /no effect|ignor|never (chang|updat|sav)|not (be )?(chang|updat|sav|persist)|unchanged|(doesn't|don't|does not|do not) (chang|updat|sav|persist)|\bold tags\b/i] },
  { id: "short-tag-dropped", severity: "medium", title: "Tags of one or two characters are dropped without a message",
    where: /\/api\/articles|creat|publish/i, what: [/\btags?\b|taglist/i, /\bshort|\b[12][- ]?(char|letter)|\b(one|two|single)[- ]?(char|letter)|characters or (fewer|less)|(fewer|less|shorter) than (3|three)/i] },
  { id: "favorited-unknown-user", severity: "medium", title: "Filtering by an unknown favorited user returns 500",
    where: /\/api\/articles/i, what: [/favou?rited/i, /exist|unknown|not found|no such|invalid/i, /\b500\b|crash/i] },
  { id: "bad-limit", severity: "medium", title: "A limit or offset that is not a number returns 500",
    where: /\/api\/articles/i, what: [/\b(limit|offset)\b/i, /non-?numeric|\bNaN\b|not a number|invalid|\babc\b|letters|\bsql\b/i] },
  { id: "malformed-token", severity: "low", title: "A malformed Authorization header returns 500, not 401",
    where: /./, what: [/authoriz|\btoken\b/i, /malformed|invalid|garbage|no token|missing|tampered/i, /\b500\b/] },
  { id: "self-follow", severity: "low", optional: true, title: "A user can follow their own account",
    where: /follow/i, what: [/follow/i, /themsel(f|ves)|yourself|own (profile|account|username)|\bself\b/i] },
  { id: "signup-format", severity: "low", optional: true, title: "Signup accepts a malformed email or a blank username",
    where: /\/api\/users\b|sign ?up|regist/i, what: [/e-?mail|user ?name/i, /malformed|format|whitespace|spaces|not an email|no @|without (an )?@|invalid e-?mail/i] },
];

export const ROUTES = [
  "POST /api/users", "POST /api/users/login", "GET /api/user", "PUT /api/user",
  "GET /api/articles", "POST /api/articles", "GET /api/articles/feed", "GET /api/articles/:slug", "PUT /api/articles/:slug", "DELETE /api/articles/:slug",
  "POST /api/articles/:slug/favorite", "DELETE /api/articles/:slug/favorite",
  "GET /api/articles/:slug/comments", "POST /api/articles/:slug/comments", "DELETE /api/articles/:slug/comments/:commentId",
  "GET /api/profiles/:username", "POST /api/profiles/:username/follow", "DELETE /api/profiles/:username/follow", "GET /api/tags",
];
