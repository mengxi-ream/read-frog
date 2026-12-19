import type { ReactNode } from "react"
import type { Components, ExtraProps, StreamdownProps } from "streamdown/core"
import { cjk } from "@streamdown/cjk"
import { IconChevronRight } from "@tabler/icons-react"
import { useLayoutEffect, useRef, useState } from "react"
import { defaultRehypePlugins, Streamdown } from "streamdown/core"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

/** How a table is laid out: its columns' least widths and its outer cells' padding. */
interface TableLayout {
  column: string
  first: string
  edge: string
}

/**
 * The layouts a table tries, in order, until it fits its box. First the rule:
 * headers and cells wrap, but no column gets narrower than 3em, and the first
 * (the row's name) not narrower than 4.5em, so a CJK name keeps four
 * characters a line; the outer cells are 12px in, as text in a box is. When
 * that does not fit, the table is laid out as it comes, as tables were
 * before: a table that showed whole still does.
 */
const TABLE_LAYOUTS: readonly TableLayout[] = [
  { column: "3em", first: "4.5em", edge: "12px" },
  { column: "0px", first: "0px", edge: "8px" },
]

/**
 * Too wide even as it comes: the table scrolls inside its box, and squeezes
 * less, so a cell is not both cut off and three lines tall.
 */
const SCROLLING_LAYOUT: TableLayout = { column: "4.5em", first: "4.5em", edge: "12px" }

/**
 * A table in its box: laid out by the first of `TABLE_LAYOUTS` that fits,
 * else scrolled, the side with more showing a fade and, on the right, a
 * button that scrolls.
 */
function ScrollTable({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ left: false, right: false })

  // Before the table is painted, so it never shows in a layout it then leaves.
  useLayoutEffect(() => {
    const outer = box.current
    const el = scroller.current
    if (!outer || !el) return undefined
    const update = () =>
      setMore({
        left: el.scrollLeft > 1,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
      })
    const apply = (layout: TableLayout) => {
      outer.style.setProperty("--table-column-min", layout.column)
      outer.style.setProperty("--table-first-min", layout.first)
      outer.style.setProperty("--table-edge", layout.edge)
    }
    const fits = () => el.scrollWidth <= el.clientWidth + 1
    const fit = () => {
      // Tried each time, so a wider panel, or a table that grew, gets the first that fits.
      const left = el.scrollLeft
      let fitted = false
      for (const layout of TABLE_LAYOUTS) {
        apply(layout)
        fitted = fits()
        if (fitted) break
      }
      if (!fitted) apply(SCROLLING_LAYOUT)
      // Trying the layouts can pull the scroll back: put it where the reader had
      // it. Only then, as setting it stops a smooth scroll the › button started.
      if (el.scrollLeft !== left) el.scrollLeft = left
      update()
    }
    fit()
    el.addEventListener("scroll", update, { passive: true })
    if (typeof ResizeObserver === "undefined") {
      return () => el.removeEventListener("scroll", update)
    }
    // The table grows after it is drawn (fonts load, the answer streams in):
    // watch it, not only its box.
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      el.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [])

  return (
    <div ref={box} className="relative my-3 overflow-hidden rounded-lg border">
      <div ref={scroller} className="overflow-x-auto">
        <table>{children}</table>
      </div>
      {more.left && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-linear-to-r from-background to-transparent"
        />
      )}
      {more.right && (
        <>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-linear-to-l from-background via-background/80 to-transparent"
          />
          <button
            type="button"
            aria-label={i18n.t("sidePanel.chat.scrollRight")}
            title={i18n.t("sidePanel.chat.scrollRight")}
            onClick={() =>
              scroller.current?.scrollBy({
                left: scroller.current.clientWidth * 0.8,
                behavior: "smooth",
              })
            }
            className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border bg-background text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <IconChevronRight className="size-3.5" />
          </button>
        </>
      )}
    </div>
  )
}

/**
 * Streamdown draws each element with its own Tailwind classes and buttons. The
 * answer's look is the classes on `ChatMarkdown` instead, so every element it
 * would draw is drawn as the plain element, and the few that do more are ours.
 */
const COMPONENTS: Components = {
  p: "p",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  ul: "ul",
  ol: "ol",
  li: "li",
  blockquote: "blockquote",
  hr: "hr",
  strong: "strong",
  sup: "sup",
  sub: "sub",
  section: "section",
  pre: "pre",
  code: "code",
  thead: "thead",
  tbody: "tbody",
  tr: "tr",
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  // An answer is written by a model that read a web page, and an image loads
  // from whatever address the answer gives it, with whatever the address
  // carries. So an image is shown as a link, which goes nowhere unless clicked.
  img: ({ src, alt }) => {
    if (typeof src !== "string" || !src) return null
    // Its address is still being written: Streamdown stands in one of its own.
    if (src.startsWith("streamdown:")) return alt ? <span>{alt}</span> : null
    return (
      <a href={src} target="_blank" rel="noreferrer noopener">
        {alt || src}
      </a>
    )
  },
  // A cell's least width is on a block inside it: a table ignores one on the
  // cell. The values are `ScrollTable`'s layout; the fallbacks, its first.
  th: ({ node: _node, children, ...props }) => (
    <th {...props}>
      <div className="min-w-[var(--table-column-min,3em)]">{children}</div>
    </th>
  ),
  td: ({ node: _node, children, ...props }) => (
    <td {...props}>
      <div className="min-w-[var(--table-column-min,3em)]">{children}</div>
    </td>
  ),
  table: ({ children }) => <ScrollTable>{children}</ScrollTable>,
}

// remark-cjk-friendly, by way of @streamdown/cjk: `**revival（复兴）**是` is
// bold, as a reader of Chinese or Japanese expects; CommonMark alone leaves the
// asterisks.
const PLUGINS: StreamdownProps["plugins"] = { cjk }

/**
 * What Streamdown does to an answer's unfinished end, so it doesn't show as
 * Markdown syntax: `**bold` is bold already, and a link whose address is still
 * coming is its words alone, not a link to an address cut off.
 */
const REMEND: StreamdownProps["remend"] = { linkMode: "text-only" }

/**
 * Emphasis or strikethrough marks at the very end of what is written so far.
 * One that opens has no words after it yet, so Streamdown cannot complete it,
 * and it would show as asterisks until they came; in Chinese or Japanese it
 * comes right after a word. One that closes, Streamdown closes again. So they
 * wait for what comes next, but not an escaped one: that is a character.
 */
const MARKS_AT_END = /(^|[^\\])(?:[*_]{1,3}|~{1,2})$/

/** A line that is a table's row: it starts with a pipe, after at most three spaces. */
const TABLE_ROW = /^ {0,3}\|/

/** The line under a table's head: dashes for each column, with a colon at either end. */
const DELIMITER_ROW = /^ {0,3}\|?(?:\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/

/** How many cells a row has: what is between its pipes, not counting an escaped one. */
function cellCount(row: string): number {
  return row.replaceAll("\\|", "").trim().replace(/^\|/, "").replace(/\|$/, "").split("|").length
}

/**
 * The line a table starts on, when the answer ends with one that Markdown
 * cannot yet tell is a table: its head, and the line under it until that has a
 * cell for every column. Until then, it would show as a line of pipes.
 */
function unfinishedTableAt(lines: readonly string[]): number | undefined {
  const end = lines.at(-1) === "" ? lines.length - 1 : lines.length
  let start = end
  while (start > 0 && TABLE_ROW.test(lines[start - 1] ?? "")) start -= 1
  if (end - start === 1) return start
  if (end - start !== 2) return undefined
  const head = lines[start] ?? ""
  const under = lines[start + 1] ?? ""
  return DELIMITER_ROW.test(under) && cellCount(under) === cellCount(head) ? undefined : start
}

/**
 * What of the answer to draw while it is written: all of it but a table it has
 * only started (`unfinishedTableAt`) and `MARKS_AT_END`.
 */
function writtenSoFar(text: string): string {
  const lines = text.split("\n")
  const table = unfinishedTableAt(lines)
  const shown = table === undefined ? text : lines.slice(0, table).join("\n")
  return shown.replace(MARKS_AT_END, "$1")
}

type HastParent = Pick<NonNullable<ExtraProps["node"]>, "children">

/** Blocks an answer's last words end, when it ends with one. */
const TEXT_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6"])
/**
 * Blocks to look inside: their last words are in the last block in them or, in
 * a tight list item, in the item itself.
 */
const WRAPPING_BLOCKS = new Set(["ul", "ol", "li", "blockquote", "section"])
/** Blocks after which the answer has no words to end. */
const WORDLESS_BLOCKS = new Set(["pre", "table", "hr"])

/**
 * The paragraph, heading or list item an answer's last words end; none when it
 * ends with a table, a code block or a rule.
 */
function lastWordsBlock(tree: HastParent): HastParent | null {
  let block = tree
  for (;;) {
    const last = block.children.findLast(
      (child) => child.type === "element" || (child.type === "text" && child.value.trim() !== ""),
    )
    if (last?.type === "element") {
      if (TEXT_BLOCKS.has(last.tagName)) return last
      if (WORDLESS_BLOCKS.has(last.tagName)) return null
      if (WRAPPING_BLOCKS.has(last.tagName)) {
        block = last
        continue
      }
    }
    // Words, or an element in them such as a link, end the block they are in.
    return block === tree ? null : block
  }
}

/** Shown only in the answer's last block: see `ANSWER_CLASS_NAME`. */
const WRITING_DOT_CLASS_NAME =
  "ml-1 hidden size-2 animate-pulse rounded-full bg-foreground/40 align-middle motion-reduce:animate-none"

/**
 * While the answer is written, a dot after its last words. Inside a table or a
 * code block it would read as part of it, so an answer that ends with one has none.
 * Streamdown draws each block of the answer on its own, through these plugins,
 * and draws a block again only when it changes: every block that ends in words
 * gets a dot, and only the one in the last block shows, so a block the answer
 * has moved past need not be drawn again to lose its dot.
 */
function rehypeWritingDot() {
  return (tree: HastParent) => {
    lastWordsBlock(tree)?.children.push({
      type: "element",
      tagName: "span",
      properties: {
        className: [WRITING_DOT_CLASS_NAME],
        dataSlot: "writing-dot",
        ariaHidden: "true",
      },
      children: [],
    })
  }
}

/**
 * Streamdown's own rehype plugins but `harden`: sanitizing already drops an
 * address the browser should not open (`javascript:`), and `harden`, which
 * Streamdown lets through every address, would then put a gray "[blocked]",
 * in English, where the link's words were. Without it the words stay, as
 * before. A list given to Streamdown replaces its own, so this one is always
 * given, and the dot is added after sanitizing.
 */
const { harden: _harden, ...SAFE_REHYPE_PLUGINS } = defaultRehypePlugins
const REHYPE_PLUGINS = Object.values(SAFE_REHYPE_PLUGINS)
const WRITING_REHYPE_PLUGINS = [...REHYPE_PLUGINS, rehypeWritingDot]

/**
 * An answer's Markdown, set for a narrow column. Body 14px on a 22.75px line;
 * h1 18, h2 16, h3 and h4 14, all semibold; code and tables 12, code in a table
 * 0.9em of that. Blocks are 12px apart and a rule 24px from what is around it;
 * headings 24px under what is above them (20px for h3 and h4). Bullets and
 * numbers share one 24px indent, so "10." fits. Links are the text's colour,
 * their underline light until hovered.
 */
const ANSWER_CLASS_NAME = cn(
  // The margins below space the blocks, not Streamdown's 16px between them.
  "min-w-0 space-y-0 text-base leading-relaxed wrap-break-word",
  "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
  "[&>:last-child_[data-slot=writing-dot]]:inline-block",
  "[&_hr]:my-6 [&_p]:my-3",
  "[&_h1]:mt-6 [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:leading-snug [&_h1]:font-semibold",
  "[&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:leading-snug [&_h2]:font-semibold",
  "[&_h3]:mt-5 [&_h3]:mb-1.5 [&_h3]:text-base [&_h3]:font-semibold",
  "[&_h4]:mt-5 [&_h4]:mb-1.5 [&_h4]:text-base [&_h4]:font-semibold",
  "[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6",
  "[&_li]:my-1 [&_li_ol]:my-1 [&_li_ul]:my-1 [&_li::marker]:text-muted-foreground",
  "[&_a]:underline [&_a]:decoration-foreground/30 [&_a]:underline-offset-2 [&_a:hover]:decoration-foreground [&_strong]:font-semibold",
  "[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
  "[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-sm [&_code]:leading-normal",
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:px-3 [&_pre]:py-2.5 [&_pre]:text-sm [&_pre]:leading-normal [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_table]:leading-normal",
  // Code in a cell at 0.9em, as before: at 12px it widened tables that showed whole.
  "[&_td_code]:text-[0.9em] [&_th_code]:text-[0.9em]",
  // Cells padded 8px a side, but the outer ones and the first column as the layout has them.
  "[&_td]:border-t [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_td+td]:border-l [&_th]:bg-muted/60 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:align-bottom [&_th]:font-medium [&_th+th]:border-l",
  "[&_td:first-child]:pl-[var(--table-edge,12px)] [&_td:first-child>div]:min-w-[var(--table-first-min,4.5em)] [&_td:last-child]:pr-[var(--table-edge,12px)] [&_th:first-child]:pl-[var(--table-edge,12px)] [&_th:first-child>div]:min-w-[var(--table-first-min,4.5em)] [&_th:last-child]:pr-[var(--table-edge,12px)]",
)

/**
 * Drawn by Streamdown, a block at a time: a block the answer is done with is
 * not drawn again while the rest streams in, and the end still being written
 * is completed first (`REMEND`). An answer is drawn the same way once it is
 * written, and when it is read back later, so nothing is drawn anew as it ends.
 */
export function ChatMarkdown({ text, writing = false }: { text: string; writing?: boolean }) {
  return (
    <Streamdown
      className={ANSWER_CLASS_NAME}
      components={COMPONENTS}
      plugins={PLUGINS}
      remend={REMEND}
      rehypePlugins={writing ? WRITING_REHYPE_PLUGINS : REHYPE_PLUGINS}
      controls={false}
      isAnimating={writing}
    >
      {writing ? writtenSoFar(text) : text}
    </Streamdown>
  )
}
