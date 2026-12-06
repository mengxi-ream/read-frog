import type { ComponentType, CSSProperties, ReactNode } from "react"
import type { SiteIntroId } from "@/utils/site-intro/registry"
import { IconCheck } from "@tabler/icons-react"
import { cn } from "@/utils/styles/utils"

// The website's feature tiles (apps/www/src/components/bento/scenes.tsx on the All features
// page), copied: same primitives and timings, so a card and the page it links to look alike.
// Their classes are styled by ./art-css.ts.

function at(ms: number, vars: Record<string, string> = {}): CSSProperties {
  return { "--d": `${ms}ms`, ...vars } as CSSProperties
}

type Tone = "body" | "heading" | "data" | "accent"

const TONES: Record<Tone, string> = {
  body: "h-1 bg-(--art-bar)",
  heading: "h-[5px] bg-(--art-heading)",
  data: "h-1 bg-(--art-data)",
  accent: "h-1 bg-(--art-accent)",
}

function Bar({
  w,
  tone = "body",
  className,
  style,
}: {
  w: number
  tone?: Tone
  className?: string
  style?: CSSProperties
}) {
  return (
    <span
      className={cn("block shrink-0 rounded-[2px]", TONES[tone], className)}
      style={{ width: w, ...style }}
    />
  )
}

function Stage({ children }: { children: ReactNode }) {
  return <div className="relative h-[118px] w-[126px]">{children}</div>
}

function Win({
  className,
  style,
  children,
}: {
  className?: string
  style?: CSSProperties
  children?: ReactNode
}) {
  return (
    <div className={cn("art-win absolute overflow-hidden", className)} style={style}>
      {children}
    </div>
  )
}

function Badge({
  className,
  style,
  children,
}: {
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        "absolute flex size-6 items-center justify-center rounded-full bg-(--art-accent) text-accent-foreground [&_svg]:size-3.5",
        className,
      )}
      style={style}
    >
      {children}
    </span>
  )
}

function PdfPage({ tone, from = 0 }: { tone: "body" | "data"; from?: number }) {
  const lines = (widths: number[], start: number) =>
    widths.map((width, index) => (
      <Bar
        key={width}
        w={width}
        tone={tone}
        className={from ? "b-wipe" : undefined}
        style={from ? at(start + index * 90) : undefined}
      />
    ))
  return (
    <div className="flex flex-col gap-[5px] p-2">
      <Bar w={30} tone="heading" />
      {lines([40, 34], from)}
      <span className="my-0.5 h-4 w-full rounded-[3px] bg-(--art-surface)" />
      {lines([38, 26], from + 180)}
    </div>
  )
}

const UNTRANSLATED: readonly number[] = []

function BookParagraph({
  widths,
  translated = UNTRANSLATED,
  from = 0,
}: {
  widths: readonly number[]
  translated?: readonly number[]
  from?: number
}) {
  return (
    <div className="flex flex-col gap-[4px]">
      {widths.map((width) => (
        <Bar key={width} w={width} />
      ))}
      {translated.map((width, index) => (
        <Bar key={-width} w={width} tone="data" className="b-wipe" style={at(from + index * 90)} />
      ))}
    </div>
  )
}

function EbookReader() {
  return (
    <Stage>
      <div className="b-rise absolute inset-x-0 top-3 h-[92px]" style={at(0)}>
        <Win className="top-0 left-0 h-full w-[62px] rounded-r-none px-2.5 pt-3">
          <Bar w={24} tone="heading" />
          <div className="mt-2.5 flex flex-col gap-2">
            <BookParagraph widths={[42, 38, 44, 26]} />
            <BookParagraph widths={[40, 30]} />
          </div>
        </Win>
        <Win className="top-0 right-0 h-full w-[62px] rounded-l-none px-2.5 pt-3">
          <div className="flex flex-col gap-2">
            <BookParagraph widths={[42, 36]} translated={[40, 28]} from={500} />
            <BookParagraph widths={[44, 32]} translated={[38, 22]} from={900} />
          </div>
        </Win>
        <span className="absolute inset-y-0 left-1/2 w-4 -translate-x-1/2 bg-[linear-gradient(90deg,transparent,var(--art-ring)_45%,var(--art-ring)_55%,transparent)]" />
      </div>
    </Stage>
  )
}

function PdfTranslation() {
  return (
    <Stage>
      <Win
        className="b-move top-3 left-[66px] h-[92px] w-[58px]"
        style={at(450, { "--x": "-52px" })}
      >
        <PdfPage tone="data" from={800} />
      </Win>
      <Win className="b-rise top-3 left-[4px] z-10 h-[92px] w-[58px]" style={at(0)}>
        <PdfPage tone="body" />
      </Win>
    </Stage>
  )
}

function Mcp() {
  const row = "flex items-center gap-1.5 border-t border-(--art-ring) px-1.5 py-1.5"
  return (
    <Stage>
      <Win className="b-rise top-[30px] left-0 h-[56px] w-[46px] p-1.5" style={at(0)}>
        <span className="flex size-3.5 items-center justify-center rounded-full bg-(--art-heading)" />
        <Bar w={32} className="mt-1.5" />
        <Bar w={24} className="mt-1" />
        <span className="mt-1.5 block h-2 w-full rounded-[3px] bg-(--art-surface)" />
      </Win>
      <svg aria-hidden className="absolute top-[56px] left-[46px] h-1 w-5 overflow-visible">
        <line
          x1="0"
          y1="2"
          x2="20"
          y2="2"
          pathLength="1"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="b-draw stroke-(--art-heading)"
          style={at(450, { "--t": "350ms" })}
        />
      </svg>
      <span
        className="b-travel absolute top-[55px] left-[44px] size-1.5 rounded-full bg-(--art-accent)"
        style={at(750, { "--x": "22px" })}
      />
      <Win className="b-rise top-4 right-0 h-[86px] w-[60px]" style={at(150)}>
        <div className="flex gap-1.5 bg-(--art-strip) px-1.5 py-1.5">
          <Bar w={18} tone="heading" />
          <Bar w={22} tone="heading" />
        </div>
        <div className={row}>
          <Bar w={16} />
          <Bar w={26} />
        </div>
        <div className={row}>
          <Bar w={20} />
          <Bar w={20} />
        </div>
        <div className={cn(row, "b-slide bg-(--art-accent)/8")} style={at(1350)}>
          <Bar w={16} tone="accent" />
          <Bar w={24} tone="data" />
        </div>
      </Win>
    </Stage>
  )
}

function Notebase() {
  const row = "flex items-center gap-2 border-t border-(--art-ring) px-2 py-[7px]"
  return (
    <Stage>
      <Win className="b-rise inset-x-0 top-3 h-[94px]" style={at(0)}>
        <div className="flex gap-2 bg-(--art-strip) px-2 py-[7px]">
          <Bar w={26} tone="heading" />
          <Bar w={34} tone="heading" />
          <Bar w={20} tone="heading" />
        </div>
        <div className={row}>
          <Bar w={26} />
          <Bar w={38} />
          <Bar w={16} />
        </div>
        <div className={row}>
          <Bar w={22} />
          <Bar w={30} />
          <Bar w={20} />
        </div>
        <div className={cn(row, "b-slide bg-(--art-accent)/8")} style={at(650, { "--x": "-16px" })}>
          <Bar w={26} tone="accent" />
          <Bar w={40} tone="data" />
          <Bar w={14} tone="data" />
        </div>
      </Win>
      <Badge className="b-pop top-0 right-0.5" style={at(1150)}>
        <IconCheck stroke={3} />
      </Badge>
    </Stage>
  )
}

/** The scene beside each intro's words. */
export const INTRO_SCENES = {
  mcp: Mcp,
  paper: PdfTranslation,
  ebook: EbookReader,
  dictionary: Notebase,
} satisfies Record<SiteIntroId, ComponentType>
