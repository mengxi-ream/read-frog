import { z } from "zod"
import { MAX_CUSTOM_CSS_LENGTH } from "./translate"

/**
 * A manga site: where its pages are, for manga translation (utils/manga). It gets the manga button
 * on a page where `images` find a page. Other sites, and one whose `images` find none any more, get
 * it once the reader said that what was picked are the pages (side/manga/pick-pages.ts); but not one
 * with `canvas` or `strips`, where nothing is picked.
 */
export const mangaSiteRuleSchema = z.object({
  // The page pictures: <img> elements, or the <canvas> a site's reader draws a page on. An
  // element of another kind stands for the pictures inside it.
  images: z.array(z.string()).min(1),
  // The reader draws its pages on a canvas: a script in the page records how (see
  // entrypoints/manga-canvas.content). It comes only to the hosts of the rules this version
  // ships with (`MANGA_CANVAS_MATCHES`). At those of a rule published since, or a user's own, a
  // canvas is known by its pixels: one that another site's pictures keep from being read can't be
  // translated.
  canvas: z.boolean().optional(),
  // The reader cuts each page into strips and lays them over one another: an element of `images`
  // that is no picture holds one page, put together again from all the pictures in it.
  strips: z.boolean().optional(),
  // For a reader whose pages aren't in the order they are read in the document: they are read as
  // they lie, from top to bottom, and side by side from right to left while this selector finds
  // something on the page, or else from left to right.
  rightToLeft: z.string().optional(),
  // For a reader that counts what is around its pages, or takes the last of it for its own: a
  // page's translation goes in the closest element around it that this selector matches, or else
  // at the end of <body>, and not beside the picture.
  holder: z.string().optional(),
  // What the reader lays over its pages to hide the ones beside those it shows.
  curtain: z.string().optional(),
  // For a reader that has an address for each page, and loads none of the next ones ahead: finds the
  // link to the next page. The site is then asked for the pages ahead, each once more than the reader
  // asks for it.
  nextPage: z.string().optional(),
  // For a reader that loads the pictures of the next pages by itself, from files whose names don't
  // tell which comes next: this is in the address of the answer that lists those names in order.
  pageList: z.string().optional(),
  // A picture whose address has one of these in it is a placeholder, such as a spinner, not
  // a page.
  ignoreSources: z.array(z.string()).optional(),
})

export type MangaSiteRule = z.infer<typeof mangaSiteRuleSchema>

/**
 * A per-site translation rule. Built-in rules ship with the extension (and
 * update between releases, see utils/site-rules/remote) and user rules live in
 * config; every rule whose `matches` hits the current URL applies.
 * Array fields are unioned across matching rules; scalar fields are last-wins
 * (user rules come after built-in rules, so user values take precedence), but
 * for those of `manga`: a switch is on once any rule sets it, and every rule's
 * selectors count.
 *
 * URL patterns accept bare hostnames ("github.com"), subdomain wildcards
 * ("*.example.com"), path wildcards (e.g. "github.com/<user>/settings"), and
 * full match patterns ("https://example.com" plus a path wildcard). Query
 * strings are ignored when matching. "*" covers every http(s) page;
 * "<all_urls>" covers every URL, local files and data:/blob: frames included.
 * `contentTypes` narrows a rule to kinds of document rather than sites.
 *
 * This schema is deliberately lenient (structure only): an invalid selector or
 * URL pattern is dropped with a warning at resolve time instead of failing the
 * schema. Failing it, the config would read as one that needs a repair
 * (`parseConfig` drops the bad entry), and its next write would keep the
 * config in the backups. Strict validation (size caps, duplicate ids) happens
 * in the options-page editor before save.
 */
export const siteRuleSchema = z.object({
  id: z.string().min(1),
  description: z.string().optional(),
  matches: z.union([z.string(), z.array(z.string())]),
  excludeMatches: z.array(z.string()).optional(),
  // Document MIME types (`document.contentType`) the rule is limited to. When
  // listed, the rule applies only if the URL matches AND the document is one of
  // these types, which is how a rule targets a kind of page instead of a site:
  // the browser's plain-text viewer shows a whole .txt or .md file as one
  // generated <pre> on any host. Compared case-insensitively, parameters such as
  // "; charset=utf-8" ignored. Omitted means any type.
  contentTypes: z.array(z.string()).optional(),
  excludeSelectors: z.array(z.string()).optional(),
  "excludeSelectors.add": z.array(z.string()).optional(),
  "excludeSelectors.remove": z.array(z.string()).optional(),
  includeSelectors: z.array(z.string()).optional(),
  "includeSelectors.add": z.array(z.string()).optional(),
  "includeSelectors.remove": z.array(z.string()).optional(),
  forceBlockNodeSelectors: z.array(z.string()).optional(),
  "forceBlockNodeSelectors.add": z.array(z.string()).optional(),
  "forceBlockNodeSelectors.remove": z.array(z.string()).optional(),
  forceBlockStyleSelectors: z.array(z.string()).optional(),
  "forceBlockStyleSelectors.add": z.array(z.string()).optional(),
  "forceBlockStyleSelectors.remove": z.array(z.string()).optional(),
  forceInlineNodeSelectors: z.array(z.string()).optional(),
  "forceInlineNodeSelectors.add": z.array(z.string()).optional(),
  "forceInlineNodeSelectors.remove": z.array(z.string()).optional(),
  forceInlineStyleSelectors: z.array(z.string()).optional(),
  "forceInlineStyleSelectors.add": z.array(z.string()).optional(),
  "forceInlineStyleSelectors.remove": z.array(z.string()).optional(),
  preserveTextSelectors: z.array(z.string()).optional(),
  "preserveTextSelectors.add": z.array(z.string()).optional(),
  "preserveTextSelectors.remove": z.array(z.string()).optional(),
  // Inline atoms: rendered formulas (KaTeX, MathJax, MathML, Wikipedia math)
  // whose subtree is opaque to translation. Bilingual mode replaces each with a
  // placeholder in the request and clones the original back into the
  // translation. Atoms also block the walk like preserveTextSelectors.
  atomSelectors: z.array(z.string()).optional(),
  "atomSelectors.add": z.array(z.string()).optional(),
  "atomSelectors.remove": z.array(z.string()).optional(),
  // Hidden regions the walk still enters: menus and panels a site shows with
  // pure CSS (`:hover`, `:checked`) change no DOM when they open, so a walk
  // that skipped them while hidden would never come back. Their content is
  // labeled up front and translated through the usual viewport gate.
  walkHiddenSelectors: z.array(z.string()).optional(),
  "walkHiddenSelectors.add": z.array(z.string()).optional(),
  "walkHiddenSelectors.remove": z.array(z.string()).optional(),
  // Tag-NAME lists (not CSS selectors) that patch the built-in DOM tag sets
  // (see DEFAULT_TAG_SETS in utils/constants/dom-rules). Delta-only by design:
  // there is deliberately no bare base key, so a rule can never be misread as
  // replacing the defaults. Entries are validated at resolve time; invalid tag
  // names are dropped with a warning.
  "dontWalkTags.add": z.array(z.string()).optional(),
  "dontWalkTags.remove": z.array(z.string()).optional(),
  "dontWalkButTranslateTags.add": z.array(z.string()).optional(),
  "dontWalkButTranslateTags.remove": z.array(z.string()).optional(),
  "mainContentIgnoreTags.add": z.array(z.string()).optional(),
  "mainContentIgnoreTags.remove": z.array(z.string()).optional(),
  "forceBlockTags.add": z.array(z.string()).optional(),
  "forceBlockTags.remove": z.array(z.string()).optional(),
  "forceInlineTranslationTags.add": z.array(z.string()).optional(),
  "forceInlineTranslationTags.remove": z.array(z.string()).optional(),
  minCharacters: z.number().int().min(0).optional(),
  minWords: z.number().int().min(0).optional(),
  // Same-origin frames lazily load selection tools on a real gesture by
  // default. True eagerly injects host + selection in existing/future frames,
  // including cross-origin ones; false disables lazy activation too. Matching
  // frame URLs can opt in independently. Refresh after changing this setting.
  injectIntoIframes: z.boolean().optional(),
  // LaTeXML (arXiv HTML) draws some prose boxes as fixed-size SVG pictures,
  // which the walk never enters. True reflows text-only ones into temporary
  // HTML cards so they can be translated; SVG diagrams stay untouched.
  reflowLatexmlTextBoxes: z.boolean().optional(),
  injectedCss: z.string().max(MAX_CUSTOM_CSS_LENGTH).optional(),
  "injectedCss.add": z.array(z.string().max(MAX_CUSTOM_CSS_LENGTH)).optional(),
  enabled: z.boolean().optional(),
  manga: mangaSiteRuleSchema.optional(),
})

export type SiteRule = z.infer<typeof siteRuleSchema>

/** Editor-enforced cap on the serialized user rules document (not in the schema — see note above). */
export const MAX_SITE_RULES_JSON_LENGTH = 65536
/** Editor-enforced cap on the number of user rules. */
export const MAX_USER_SITE_RULES = 200

// `.default(...)` is load-bearing: a config stored before this field existed
// parses as it is during the upgrade window, instead of reading as one that
// needs a repair (`parseConfig`), which its next write keeps in the backups
// (same pattern as `uiLanguage` in config.ts).
export const siteRulesConfigSchema = z
  .object({
    userRules: z.array(siteRuleSchema),
    disabledBuiltInRules: z.array(z.string()),
  })
  .default({ userRules: [], disabledBuiltInRules: [] })

export type SiteRulesConfig = z.infer<typeof siteRulesConfigSchema>
