// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { SiteRule } from "@/types/config/site-rules"
import { afterEach, describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { PARAGRAPH_ATTRIBUTE, WALKED_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { extractTextContent, walkAndLabelElement } from "../traversal"

function setHost(host: string) {
  setUrl(`https://${host}/some/path`)
}

function setUrl(url: string) {
  Object.defineProperty(window, "location", {
    value: new URL(url),
    writable: true,
  })
}

function configWithUserRule(rule: Partial<SiteRule>): Config {
  const config = structuredClone(DEFAULT_CONFIG)
  config.siteRules = {
    userRules: [{ id: "test-rule", matches: "include-example.org", ...rule }],
    disabledBuiltInRules: [],
  }
  return config
}

// X builds its user cards with React, which nests the follow <button> inside
// the card's <button>. The HTML parser would close the outer button instead, so
// fixtures write <x-button> and swap in real buttons through the DOM API.
function upgradeXButtons(root: ParentNode) {
  for (const placeholder of root.querySelectorAll("x-button")) {
    const button = document.createElement("button")
    for (const { name, value } of placeholder.attributes) button.setAttribute(name, value)
    button.append(...placeholder.childNodes)
    placeholder.replaceWith(button)
  }
}

// The paragraph label can land on the selected element or on the block inside
// it that holds the text.
function hasLabeledText(id: string) {
  const element = document.getElementById(id)!
  return (
    element.hasAttribute(PARAGRAPH_ATTRIBUTE) ||
    element.querySelector(`[${PARAGRAPH_ATTRIBUTE}]`) !== null
  )
}

describe("includeSelectors whitelist", () => {
  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("only labels paragraphs inside the whitelisted subtree", () => {
    setHost("include-example.org")
    document.body.innerHTML = `
      <article><p id="inside">Inside the whitelist</p></article>
      <div class="sidebar"><p id="outside">Outside the whitelist</p></div>
    `

    walkAndLabelElement(document.body, "w1", configWithUserRule({ includeSelectors: ["article"] }))

    expect(document.querySelector("#inside")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#outside")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  it("labels everything when the rule has no includeSelectors", () => {
    setHost("include-example.org")
    document.body.innerHTML = `
      <article><p id="inside">Inside</p></article>
      <div class="sidebar"><p id="outside">Outside</p></div>
    `

    walkAndLabelElement(
      document.body,
      "w1",
      configWithUserRule({ excludeSelectors: [".unrelated"] }),
    )

    expect(document.querySelector("#inside")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#outside")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  it("labels Steam app descriptions without the obsolete iframe include (issue #1923)", () => {
    setUrl("https://store.steampowered.com/app/2453660/Hoop_Land/")
    document.body.innerHTML = `
      <div class="game_description_snippet">
        <p id="description">Build a basketball legacy across seasons and leagues.</p>
      </div>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    expect(document.querySelector("#description")!.hasAttribute(WALKED_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#description")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  it("labels a YouTube watch title when the A/B layout has no h1 ancestor", () => {
    setUrl("https://www.youtube.com/watch?v=video-id")
    document.body.innerHTML = `
      <div id="title-row">
        <yt-formatted-string class="ytd-watch-metadata" id="watch-title">
          A visible video title rendered without a heading wrapper
        </yt-formatted-string>
      </div>
    `

    const title = document.querySelector("#watch-title") as HTMLElement
    walkAndLabelElement(title, "hover-walk", structuredClone(DEFAULT_CONFIG))

    expect(title.hasAttribute(WALKED_ATTRIBUTE)).toBe(true)
    expect(title.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  it("lets excludeSelectors carve holes inside the whitelisted subtree", () => {
    setHost("include-example.org")
    document.body.innerHTML = `
      <article>
        <p id="kept">Translate me</p>
        <div class="code-sample"><p id="carved">Do not translate</p></div>
      </article>
    `

    walkAndLabelElement(
      document.body,
      "w1",
      configWithUserRule({
        includeSelectors: ["article"],
        excludeSelectors: [".code-sample"],
      }),
    )

    expect(document.querySelector("#kept")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#carved")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  it("does not apply the whitelist on other sites", () => {
    setHost("other-site.org")
    document.body.innerHTML = `<div class="sidebar"><p id="outside">Text</p></div>`

    walkAndLabelElement(document.body, "w1", configWithUserRule({ includeSelectors: ["article"] }))

    expect(document.querySelector("#outside")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  it("does not descend into an excluded subtree for nested include targets", () => {
    setHost("include-example.org")
    document.body.innerHTML = `
      <div class="sidebar">
        <p id="noise">Ad text that stays untranslated</p>
        <div class="recommended"><p id="nested-include">Recommended article title</p></div>
      </div>
    `

    walkAndLabelElement(
      document.body,
      "w1",
      configWithUserRule({
        excludeSelectors: [".sidebar"],
        includeSelectors: [".sidebar .recommended"],
      }),
    )

    expect(document.querySelector("#nested-include")!.hasAttribute(WALKED_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#nested-include")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#noise")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  it("still blocks excluded subtrees without include targets", () => {
    setHost("include-example.org")
    document.body.innerHTML = `
      <div class="sidebar"><p id="blocked">Sidebar text</p></div>
      <div class="recommended"><p id="kept">Recommended outside sidebar</p></div>
    `

    walkAndLabelElement(
      document.body,
      "w1",
      configWithUserRule({
        excludeSelectors: [".sidebar"],
        includeSelectors: [".recommended"],
      }),
    )

    expect(document.querySelector("#blocked")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#kept")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  it("re-includes an excluded element that also matches an include selector", () => {
    setHost("include-example.org")
    document.body.innerHTML = `
      <a data-kind="issue" id="reincluded">Bug: something is broken</a>
      <a data-kind="user" id="stays-excluded">octocat</a>
    `

    walkAndLabelElement(
      document.body,
      "w1",
      configWithUserRule({
        excludeSelectors: ["a[data-kind]"],
        includeSelectors: ["a[data-kind='issue']"],
      }),
    )

    expect(document.querySelector("#reincluded")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#stays-excluded")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  // Regression: github issue-list titles are <a data-hovercard-type="issue"
  // data-testid="issue-pr-title-link">, which the built-in github rule both
  // excludes (a[data-hovercard-type]) and whitelists — the whitelist must win.
  it("labels github issue titles through the built-in rule", () => {
    setHost("github.com")
    document.body.innerHTML = `
      <ul>
        <li>
          <h3><a data-hovercard-type="issue" data-testid="issue-pr-title-link" href="/facebook/react/issues/1" id="issue-title">Bug: useEffect fires twice in strict mode</a></h3>
        </li>
        <li>
          <a data-hovercard-type="user" href="/gaearon" id="user-link">gaearon</a>
        </li>
      </ul>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    expect(document.querySelector("#issue-title")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#user-link")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  // Regression: the current issue list renders titles as
  // <a data-testid="issue-listitem-title-link"> with no hovercard attribute,
  // so only a testid include selector brings them into the whitelist.
  it("labels github issue-list titles that only carry the issue-listitem testid", () => {
    setHost("github.com")
    document.body.innerHTML = `
      <ul>
        <li>
          <h3><a data-testid="issue-listitem-title-link" href="/HakanSeven12/OpenCADStudio/issues/1878" id="issue-title"><span><span data-component="Text">[REQ] OsnapZ Replace Z value with current elevation</span></span></a></h3>
        </li>
      </ul>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    expect(document.querySelector("#issue-title")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  // Markup trimmed from lowendtalk.com (Vanilla Forums): the category list,
  // a search result, a comment and the sidebar. The built-in rule used to
  // whitelist headings, post bodies, the sidebar and discussion-list meta, so
  // descriptions, search results and comment headers were never labeled.
  it("labels LowEndTalk descriptions, search results and comment headers but not usernames", () => {
    setUrl("https://lowendtalk.com/categories")
    document.body.innerHTML = `
      <div class="Column PanelColumn" id="Panel">
        <div class="Box BoxInThisDiscussion">
          <h4 id="panel-heading">In this Discussion</h4>
          <ul class="PanelInfo PanelInThisDiscussion" id="participants">
            <li><a href="/profile/batra"><span class="Aside"><span><time>12:21PM</time></span></span> <span><span class="Username">batra</span></span></a></li>
          </ul>
        </div>
      </div>
      <div class="Column ContentColumn">
        <div class="P PageDescription" id="page-description">LowEndTalk is a leading community forum for hosting professionals and enthusiasts.</div>
        <div class="ItemContent Category">
          <div role="heading" aria-level="3" class="TitleWrap"><a href="/categories/offers" class="Title">Offers</a></div>
          <div class="CategoryDescription" id="category-description">Hosting providers may post promotional offers that meet community rules.</div>
        </div>
        <ol id="search-results">
          <li class="Item-Search">
            <h3 id="search-title"><a href="/discussion/1">Paid for a dedicated server, still waiting on delivery</a></h3>
            <div class="Media-Body"><div class="Summary" id="search-summary">The provider has not answered a ticket in two weeks.</div></div>
          </li>
        </ol>
        <div class="Comment">
          <div class="Item-Header CommentHeader">
            <div class="AuthorWrap" id="author-wrap">
              <span class="Author" id="author"><a href="/profile/PuDLeZ" class="PhotoWrap" title="PuDLeZ"><img alt="PuDLeZ"></a><a href="/profile/PuDLeZ" class="Username" id="username">PuDLeZ</a></span>
              <span class="AuthorInfo"><span class="MItem RoleTitle">Member</span></span>
            </div>
          </div>
          <div class="Message userContent"><p id="comment-body">Thanks for running the giveaway again.</p></div>
          <div class="ThankedByBox" id="thanked-by"><span class="ThankedBy">Thanked by <span>2</span></span><a href="/profile/dsbnoob">dsbnoob</a> <a href="/profile/noob404">noob404</a></div>
        </div>
      </div>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    const has = (id: string, attribute: string) =>
      document.getElementById(id)!.hasAttribute(attribute)
    const unlabeled = [
      "page-description",
      "category-description",
      "search-title",
      "search-summary",
      "author-wrap",
      "comment-body",
      "panel-heading",
    ].filter((id) => !has(id, PARAGRAPH_ATTRIBUTE))
    const walkedNames = ["author", "username", "thanked-by", "participants"].filter((id) =>
      has(id, WALKED_ATTRIBUTE),
    )

    expect(unlabeled).toEqual([])
    expect(walkedNames).toEqual([])
  })

  it("keeps X usernames excluded when a nested span matches a broad include selector", () => {
    setHost("x.com")
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="User-Name" id="user-name">
          <div class="css-175oi2r">
            <span id="display-name" style="-webkit-line-clamp: 1">Read Frog</span>
            <span id="handle">@read_frog</span>
          </div>
        </div>
        <div data-testid="tweetText" id="tweet-text">
          <span>Translate this tweet</span>
        </div>
      </article>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    expect(document.querySelector("#user-name")!.hasAttribute(WALKED_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#display-name")!.hasAttribute(WALKED_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#display-name")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#handle")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    expect(document.querySelector("#tweet-text")!.hasAttribute(WALKED_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#tweet-text")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
  })

  // Logged-out x.com serves a Tailwind web app with no data-testid attributes,
  // so none of the twitter rule's older selectors match it (issue #2483). Post
  // text, quoted posts, link-card descriptions, and the profile bio all render
  // as div[dir=auto].whitespace-pre-wrap; names, handles, and timestamps carry
  // neither marker, and the trends sidebar sits outside <main>.
  it("labels X web app posts and bios that carry no data-testid (issue #2483)", () => {
    setUrl("https://x.com/superalesha/status/2119911942227959883")
    document.body.innerHTML = `
      <main>
        <div>
          <span class="max-w-full text-body font-normal text-secondary line-clamp-1" id="profile-handle">@superalesha</span>
          <div dir="auto" class="max-w-full text-body font-normal text-primary whitespace-pre-wrap wrap-anywhere" id="bio"><span>Writing GPU kernels and reading launch posts</span></div>
        </div>
        <section>
          <ul>
            <li>
              <article class="flex flex-col gap-1">
                <a href="/superalesha">
                  <div class="max-w-full text-body font-bold text-primary line-clamp-1 break-all min-w-0" id="display-name">Alexey Fateev</div>
                  <span class="max-w-full text-body font-normal text-secondary line-clamp-1" id="handle">@superalesha</span>
                </a>
                <div dir="auto" class="max-w-full text-lead font-normal text-primary whitespace-pre-wrap wrap-anywhere" id="post-text"><span>Kernel optimization now sits next to hacking in the safeguards section, says </span><a href="/AnthropicAI" class="rounded-xs x-link" id="mention">@AnthropicAI</a><button class="max-w-full font-normal text-brand" id="show-more">Show more</button></div>
                <a href="/superalesha/status/2119911942227959883" class="rounded-xs x-link" id="timestamp">2:56 PM · Nov 9, 2026</a>
              </article>
            </li>
          </ul>
        </section>
      </main>
      <aside>
        <section>
          <div role="link">
            <div dir="auto" class="max-w-full text-body font-normal text-primary line-clamp-3 whitespace-pre-wrap wrap-anywhere" id="trend">how far can 4x RTX 3090s go?</div>
          </div>
        </section>
      </aside>
    `
    const config = structuredClone(DEFAULT_CONFIG)

    walkAndLabelElement(document.body, "w1", config)

    const postText = document.querySelector("#post-text") as HTMLElement
    expect(postText.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#bio")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    const labeledChrome = ["display-name", "handle", "profile-handle", "timestamp", "trend"].filter(
      (id) => document.querySelector(`#${id}`)!.hasAttribute(PARAGRAPH_ATTRIBUTE),
    )
    expect(labeledChrome).toEqual([])
    // Mentions stay inline in the post's source text; the "Show more" button
    // inside the post body does not.
    const sourceText = extractTextContent(postText, config)
    expect(sourceText).toContain("@AnthropicAI")
    expect(sourceText).not.toContain("Show more")
  })

  // X Articles in the updated Tailwind web app render without
  // data-testid="twitterArticleReadView"; prose lives under
  // [data-article-part="title"] and [data-article-part="body"].
  it("labels X Articles in status view and excludes code block chrome", () => {
    setUrl("https://x.com/_philschmid/status/2125579472594223340")
    document.body.innerHTML = `
      <main>
        <article class="flex flex-col gap-1">
          <div id="author-name">Philipp Schmid</div>
          <div dir="auto" class="max-w-full text-lead font-normal text-primary whitespace-pre-wrap" id="intro-post"><span>Here are 5 things I changed.</span></div>
          <h1 dir="auto" data-article-part="title" class="font-article" id="article-title">5 Habits i changed when working with Gemini 4 Neon</h1>
          <div data-article-part="byline"><span id="read-time">6 min read</span></div>
          <div data-article-part="body">
            <style>.x-article-body {}</style>
            <div class="x-article-body">
              <div class="contents">
                <p class="font-article whitespace-pre-wrap" id="article-p"><span>When you use a coding agent every day, your prompt is only a small part.</span></p>
                <h3 class="font-article" id="article-h3"><strong>Remove strict rules</strong></h3>
                <blockquote class="font-article" id="article-quote"><span>A short quote inside the article.</span></blockquote>
                <ul><li class="font-article" id="article-li">Keep your global rules short.</li></ul>
                <figure><figcaption id="article-caption">Legacy vs lean stack</figcaption></figure>
                <div class="x-article-code">
                  <div><span class="x-article-code-font" id="code-lang">markdown</span><button aria-label="Copy code" id="code-copy">Copy</button></div>
                  <div class="x-article-code-body"><pre class="highlights"><code id="code-body">const x = 1</code></pre></div>
                </div>
              </div>
            </div>
          </div>
        </article>
      </main>
      <div id="S:1" style="display: none">
        <h1 dir="auto" data-article-part="title" id="ssr-duplicate-title">5 Habits i changed when working with Gemini 4 Neon</h1>
      </div>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    for (const id of [
      "intro-post",
      "article-title",
      "article-p",
      "article-h3",
      "article-quote",
      "article-li",
      "article-caption",
    ]) {
      expect(document.getElementById(id)!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    }

    for (const id of [
      "author-name",
      "read-time",
      "code-lang",
      "code-copy",
      "code-body",
      "ssr-duplicate-title",
    ]) {
      expect(document.getElementById(id)!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    }
    expect(document.getElementById("code-lang")!.hasAttribute(WALKED_ATTRIBUTE)).toBe(false)
  })

  // X Articles in focus mode (/article/...) render outside <main> and <article>,
  // and may embed tweet cards (<article>) inside [data-article-part="body"].
  it("labels X Articles in focus mode and excludes embedded post chrome", () => {
    setUrl("https://x.com/poteto/article/2069824386283319343")
    document.body.innerHTML = `
      <div class="bg-primary min-h-dvh w-full">
        <div class="contents">
          <h1 dir="auto" data-article-part="title" class="font-article" id="focus-title">Loops You Can Trust</h1>
          <div data-article-part="byline"><span id="focus-read-time">12 min read</span></div>
          <div data-article-part="body">
            <div class="x-article-body">
              <div class="contents">
                <p class="font-article whitespace-pre-wrap" id="focus-p"><span>The best way to manage agents starts with a three minute egg.</span></p>
              </div>
              <div class="my-6">
                <div role="link">
                  <article class="flex flex-col gap-1">
                    <div class="x-middot-group">
                      <a href="/systematicls"><div dir="auto" id="embedded-author">sysls</div></a>
                      <a href="/systematicls"><span id="embedded-handle">@systematicls</span></a>
                      <a href="/systematicls/status/2068744484259827902" id="embedded-date">Jun 21</a>
                    </div>
                    <div dir="auto" class="text-body whitespace-pre-wrap" id="embedded-post"><span>Being a great agentic engineer is actually just being a great manager.</span> <button id="embedded-show-more">Show more</button></div>
                    <div role="group">
                      <div data-engagement-action="generic"><button aria-label="View count"><span class="x-animated-count-visual" id="embedded-views">25K</span></button></div>
                    </div>
                  </article>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `
    const config = structuredClone(DEFAULT_CONFIG)

    walkAndLabelElement(document.body, "w1", config)

    for (const id of ["focus-title", "focus-p", "embedded-post"]) {
      expect(document.getElementById(id)!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    }

    for (const id of [
      "focus-read-time",
      "embedded-author",
      "embedded-handle",
      "embedded-date",
      "embedded-show-more",
      "embedded-views",
    ]) {
      expect(document.getElementById(id)!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    }

    for (const id of ["embedded-author", "embedded-date", "embedded-show-more", "embedded-views"]) {
      expect(document.getElementById(id)!.hasAttribute(WALKED_ATTRIBUTE)).toBe(false)
    }

    const embeddedText = extractTextContent(document.getElementById("embedded-post")!, config)
    expect(embeddedText).toContain("Being a great agentic engineer")
    expect(embeddedText).not.toContain("Show more")
  })

  // Logged-in x.com still renders the data-testid DOM, but user cards became
  // <button>/<li> and the atomic class prefix moved from css-175oi2r to
  // css-g5y9jx, so selectors tied to either stopped matching. Markup below is
  // trimmed from the live logged-in pages (2026-12-10).
  it("labels logged-in X user card bios but not names, handles or the follow button", () => {
    setUrl("https://x.com/NASA/following")
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <div data-testid="cellInnerDiv">
          <x-button data-testid="UserCell" role="button" type="button">
            <div>
              <div><div data-testid="UserAvatar-Container-NASAHubble"><a role="link" href="/NASAHubble"></a></div></div>
              <div>
                <div>
                  <div>
                    <a role="link" href="/NASAHubble"><div dir="ltr" id="cell-name"><span><span>Hubble</span></span></div></a>
                    <a role="link" href="/NASAHubble"><div dir="ltr" id="cell-handle"><span>@NASAHubble</span></div></a>
                  </div>
                  <div>
                    <x-button data-testid="14091091-follow" role="button" aria-label="Follow @NASAHubble"><div dir="ltr" id="cell-follow"><span><span>Follow</span></span></div></x-button>
                  </div>
                  <div dir="auto" style="display: none" id="cell-click-to-follow">Click to Follow NASAHubble</div>
                </div>
                <div dir="auto" id="cell-bio"><span>The official account for the Hubble Space Telescope, run by </span><a dir="ltr" role="link" href="/NASA">@NASA</a></div>
              </div>
            </div>
          </x-button>
        </div>
      </div>
    `
    upgradeXButtons(document.body)
    expect(document.querySelector("button[data-testid='UserCell'] #cell-bio")).not.toBeNull()
    const config = structuredClone(DEFAULT_CONFIG)

    walkAndLabelElement(document.body, "w1", config)

    const bio = document.getElementById("cell-bio")!
    expect(bio.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(extractTextContent(bio, config)).toContain("@NASA")
    const labeledChrome = [
      "cell-name",
      "cell-handle",
      "cell-follow",
      "cell-click-to-follow",
    ].filter(hasLabeledText)
    expect(labeledChrome).toEqual([])
  })

  it("labels logged-in X post cards: Article previews, large link cards and polls", () => {
    setUrl("https://x.com/_philschmid")
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <article data-testid="tweet">
          <div data-testid="socialContext" id="social-context" style="-webkit-line-clamp: 2; color: rgb(83, 100, 113);"><span>Pinned</span></div>
          <div data-testid="User-Name"><div dir="ltr" id="post-author"><span><span>Philipp Schmid</span></span></div></div>
          <div dir="auto" data-testid="tweetText" id="post-text"><span>A new pilot for coding agents starts today.</span></div>
          <div>
            <div data-testid="article-cover-image">
              <div><div dir="ltr"><div role="img" aria-label="Article"><span dir="ltr" id="article-badge">Article</span></div></div></div>
            </div>
            <div>
              <div><div dir="auto" id="article-card-title"><span>Try your Google AI Ultra plan in eligible coding agents</span></div></div>
              <div dir="auto" id="article-card-description" style="-webkit-line-clamp: 4"><span>Starting today in a new pilot, Google AI Ultra subscribers get more.</span></div>
            </div>
          </div>
        </article>
        <article data-testid="tweet">
          <div data-testid="card.wrapper">
            <div data-testid="card.layoutLarge.media">
              <a role="link" aria-label="nytimes.com Being a big fat sausage is no barrier" href="https://t.co/hVi5xau5ye">
                <div><div></div></div>
                <div><div><div dir="ltr" id="link-card-headline"><span>Being a big fat sausage is no barrier to heavyweight boxers</span></div></div></div>
              </a>
            </div>
          </div>
        </article>
        <article data-testid="tweet">
          <div data-testid="cardPoll">
            <div dir="ltr" style="display: none" id="poll-notice"><span>When you make a selection it cannot be changed</span></div>
            <div role="radiogroup" aria-label="Poll options">
              <div role="radio"><div dir="ltr" id="poll-option-1"><div><span><span>Smallpox eradication</span></span></div></div></div>
              <div role="radio"><div dir="ltr" id="poll-option-2"><div><span><span>First heart transplant</span></span></div></div></div>
            </div>
            <div dir="ltr" id="poll-meta"><div><span><span>120 votes</span></span><span><span>·</span></span><span><span>6 days left</span></span></div></div>
          </div>
        </article>
      </div>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    const unlabeled = [
      "post-text",
      "article-card-title",
      "article-card-description",
      "link-card-headline",
      "poll-option-1",
      "poll-option-2",
    ].filter((id) => !hasLabeledText(id))
    expect(unlabeled).toEqual([])
    // "Pinned" carries its own line-clamp style, which used to match the
    // line-clamp include and override the socialContext exclude.
    const labeledChrome = [
      "social-context",
      "post-author",
      "article-badge",
      "poll-notice",
      "poll-meta",
    ].filter(hasLabeledText)
    expect(labeledChrome).toEqual([])
  })

  // The Tailwind web app's Article preview card has no data-testid, and its
  // title and description lack the whitespace-pre-wrap class of post text.
  it("labels the title and description on X web app Article preview cards", () => {
    setUrl("https://x.com/thedankoe")
    document.body.innerHTML = `
      <main>
        <article class="flex flex-col gap-1">
          <div class="x-middot-group"><div dir="auto" id="card-author">DAN KOE</div></div>
          <div class="group/article-card isolate overflow-hidden">
            <div class="bg-(--article-tone) text-white">
              <div class="relative -mt-16">
                <div class="flex flex-col p-4">
                  <span class="text-subtext2 flex items-center" id="card-badge"><svg></svg>Article</span>
                  <div dir="auto" class="text-headline1 font-bold line-clamp-3 font-article" id="card-title">How to build a personal brand as an introvert</div>
                  <div dir="auto" class="text-body font-normal line-clamp-2 font-article" id="card-description">If you don’t start a personal brand, you will be left behind.</div>
                </div>
              </div>
            </div>
          </div>
        </article>
      </main>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    const unlabeled = ["card-title", "card-description"].filter((id) => !hasLabeledText(id))
    expect(unlabeled).toEqual([])
    const labeledChrome = ["card-author", "card-badge"].filter(hasLabeledText)
    expect(labeledChrome).toEqual([])
  })

  // The web app's cards have no data-testid either. App cards, ads and videos
  // that play in the post are drawn much like link cards, and hold app names,
  // rating counts and a play button.
  it("labels headlines and descriptions on X web app link cards but not site names or other cards", () => {
    setUrl("https://x.com/verge")
    document.body.innerHTML = `
      <main>
        <article class="flex flex-col gap-1">
          <div class="flex flex-col gap-1">
            <a href="https://t.co/HBD0MBI57s" class="x-link border-normal bg-secondary relative block rounded-md" target="_blank">
              <div class="relative w-full"><img alt=""></div>
              <div class="absolute inset-s-3 inset-e-3 bottom-3"><div class="inline-flex h-5 bg-black/75 px-2"><div class="text-subtext2 line-clamp-1 text-white" dir="auto" id="large-headline">Plaud says a hacker may have accessed your recordings</div></div></div>
            </a>
            <a href="https://t.co/HBD0MBI57s" class="x-link text-secondary block w-fit" target="_blank"><div class="text-subtext2 text-secondary line-clamp-1" id="large-site">From theverge.com</div></a>
          </div>
        </article>
        <article class="flex flex-col gap-1">
          <a href="https://t.co/2xwCN57cCg" class="x-link border-normal bg-secondary flex rounded-md" target="_blank">
            <div class="relative aspect-square"><svg></svg></div>
            <div class="flex min-w-0 flex-1 flex-col p-3">
              <div class="text-body text-secondary line-clamp-1" id="small-site">theverge.com</div>
              <div class="text-body text-primary line-clamp-2 sm:line-clamp-1" id="small-headline">Google raises Pixel 11 prices by up to $350</div>
              <div class="text-body text-secondary line-clamp-1 max-sm:hidden sm:line-clamp-2" id="small-description">Google starts 2027 with a price hike.</div>
            </div>
          </a>
        </article>
        <article class="flex flex-col gap-1">
          <a href="https://t.co/app" class="x-link border-normal flex rounded-md" target="_blank">
            <div class="flex min-w-0 flex-1 flex-col p-3">
              <div class="text-body text-primary line-clamp-2 sm:line-clamp-1" id="app-name">Pocket Casts</div>
              <div class="text-body text-secondary line-clamp-1" id="app-ratings">4.5/5.0 stars – 1,234 ratings</div>
            </div>
          </a>
        </article>
        <article class="flex flex-col gap-1">
          <a href="https://t.co/ad" class="x-link bg-secondary relative block" target="_blank">
            <div class="pointer-events-none absolute inset-s-3 inset-e-3 bottom-3"><div class="inline-flex h-5 bg-black/75 px-2"><div class="text-subtext2 line-clamp-1 text-white" id="ad-title">Save on your next order</div></div></div>
          </a>
        </article>
        <article class="flex flex-col gap-1">
          <button type="button" aria-label="Play Launch trailer" class="border-normal bg-secondary flex w-full rounded-md">
            <div class="flex min-w-0 flex-1 flex-col p-3"><div class="text-body text-primary line-clamp-2 sm:line-clamp-1" id="player-title">Launch trailer</div></div>
          </button>
        </article>
      </main>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    const unlabeled = ["large-headline", "small-headline", "small-description"].filter(
      (id) => !hasLabeledText(id),
    )
    expect(unlabeled).toEqual([])
    const labeledChrome = [
      "large-site",
      "small-site",
      "app-name",
      "app-ratings",
      "ad-title",
      "player-title",
    ].filter(hasLabeledText)
    expect(labeledChrome).toEqual([])
  })

  it("labels a logged-in X Article's title, body and author bio but not its byline", () => {
    setUrl("https://x.com/_philschmid/article/2125579472594223340")
    document.body.innerHTML = `
      <article data-testid="twitterArticleReadView" role="article">
        <div>
          <div><div data-testid="twitter-article-title" dir="auto" id="title"><span>5 Habits i changed when working with Gemini 4 Neon</span></div></div>
          <div>
            <a role="link" href="/_philschmid"><div dir="ltr" id="byline-name"><span><span>Philipp Schmid</span></span></div></a>
            <a role="link" href="/_philschmid"><div dir="ltr" id="byline-handle"><span>@_philschmid</span></div></a>
            <div dir="ltr"><span>·</span><div dir="ltr" aria-label="Nov 25"><time id="byline-date">Nov 25</time></div></div>
            <x-button data-testid="1141052916570214400-follow" role="button" aria-label="Follow @_philschmid"><div dir="ltr" id="byline-follow"><span><span>Follow</span></span></div></x-button>
          </div>
          <div role="group" aria-label="197 replies, 223 reposts, 2253 likes">
            <x-button data-testid="reply" role="button" aria-label="197 Replies. Reply"><span data-testid="app-text-transition-container"><span id="reply-count">197</span></span></x-button>
          </div>
        </div>
        <div data-testid="twitterArticleRichTextView">
          <div data-testid="longformRichTextComponent">
            <div><div id="body-p"><span><span>When you use a coding agent every day, your prompt is only a small part.</span></span></div></div>
            <div dir="ltr"><h2><div id="body-h2"><span><span>Remove strict rules</span></span></div></h2></div>
            <section>
              <div data-testid="markdown-code-block">
                <div><div dir="ltr" id="code-lang"><span>markdown</span></div><div><x-button role="button" aria-label="Copy to clipboard"></x-button></div></div>
                <pre><code id="code-body"><span>- Draft locally and show diffs before pushing</span></code></pre>
              </div>
            </section>
          </div>
        </div>
        <div role="separator"></div>
        <li data-testid="UserCell" role="listitem">
          <div>
            <div><div data-testid="UserAvatar-Container-_philschmid"></div></div>
            <div>
              <div>
                <a role="link" href="/_philschmid"><div dir="ltr" id="author-card-name"><span><span>Philipp Schmid</span></span></div></a>
                <a role="link" href="/_philschmid"><div dir="ltr" id="author-card-handle"><span>@_philschmid</span></div></a>
              </div>
              <div dir="auto" id="author-card-bio"><span>Agents and Gemini API, sharing my own views and AI news</span></div>
            </div>
          </div>
        </li>
      </article>
    `
    upgradeXButtons(document.body)

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    const unlabeled = ["title", "body-p", "body-h2", "author-card-bio"].filter(
      (id) => !hasLabeledText(id),
    )
    expect(unlabeled).toEqual([])
    const labeledChrome = [
      "byline-name",
      "byline-handle",
      "byline-date",
      "byline-follow",
      "reply-count",
      "code-lang",
      "code-body",
      "author-card-name",
      "author-card-handle",
    ].filter(hasLabeledText)
    expect(labeledChrome).toEqual([])
  })

  it("labels every message in Zendesk's agent view, line by line (Featurebase #4525)", () => {
    setUrl("https://example.zendesk.com/agent/tickets/1")
    document.body.innerHTML = `
      <nav><a href="#" id="nav-link">Unassigned tickets</a></nav>
      <article data-test-id="omni-log-comment-item">
        <div data-test-id="omni-log-item-sender" id="sender"><span>Sam from support</span></div>
        <div data-test-id="omni-log-item-message">
          <div>
            <div id="plain-div">The parcel left our warehouse on Monday.<br>We will write again when it arrives.</div>
          </div>
          <svg data-test-id="convo-log-item-read-indicator"></svg>
        </div>
      </article>
      <article data-test-id="omni-log-comment-item">
        <div data-test-id="omni-log-item-message">
          <div data-test-id="omni-log-message-content" id="one-line-content"><span id="one-line">Can you send the blue one?</span></div>
        </div>
      </article>
      <article data-test-id="omni-log-comment-item">
        <div data-test-id="omni-log-item-message">
          <div data-test-id="omni-log-message-content" id="two-line-content"><span id="two-lines"><p id="line-1">Please take two photos.</p><p id="line-2">Show the label in one of them.</p></span></div>
        </div>
      </article>
      <article data-test-id="omni-log-comment-item">
        <div data-test-id="omni-log-item-message">
          <div class="zd-comment"><p id="rich-text">Thanks for the photos.</p></div>
        </div>
      </article>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    const labeled = [...document.querySelectorAll(`[${PARAGRAPH_ATTRIBUTE}]`)].map(({ id }) => id)
    // The content elements stay out: as paragraphs, they would merge the lines
    // of a message into one translation.
    expect(labeled).toEqual(["plain-div", "one-line", "line-1", "line-2", "rich-text"])
  })

  it("labels repository descriptions in GitHub's React org repository list (issue #2483)", () => {
    setUrl("https://github.com/orgs/facebookresearch/repositories")
    document.body.innerHTML = `
      <h1 id="org-name">Meta Research</h1>
      <main>
        <ul>
          <li class="listItem__X41oTe">
            <div class="container__W45oI6">
              <h3><a href="/facebookresearch/atlas" data-testid="list-row-repo-name-and-number" id="repo-name">atlas</a></h3>
              <div class="repos-list-description width-full FormattedDescription__JqeVHv">
                <div class="prc-Truncate-Truncate-2G1eo" title="ATLAS Autoformalized Textbook Library At Scale" id="description">ATLAS Autoformalized Textbook Library At Scale</div>
              </div>
            </div>
          </li>
        </ul>
      </main>
    `

    walkAndLabelElement(document.body, "w1", structuredClone(DEFAULT_CONFIG))

    expect(document.querySelector("#description")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#org-name")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(document.querySelector("#repo-name")!.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })
})
