// Builds one HTML page with every banner for a README language: .output/banners-<locale>.html.
// Real UI captures come from capture/ (.output/shots/<locale>); render.mjs shoots each <section class="stage">.
// Usage: LOC=ja node build.mjs
import fs from "node:fs"
import path from "node:path"
import { HERE, REPO, WORK } from "./config.mjs"
import { locale } from "./locales.mjs"

const LOC = process.env.LOC || "en"
const loc = locale(LOC)
const { ext: X, web: W, L, T } = loc
const SANS = `Inter,${T.sans ? `${T.sans},` : ""}system-ui,sans-serif`
const SERIF_T = T.serif ? `${T.serif},'Source Serif 4',serif` : `'Source Serif 4',Georgia,serif`
const SHOTS = path.join(WORK, "shots", LOC)
const PROVIDER_ASSETS = path.join(REPO, "src/assets/providers")

function svgFile(p, { s = 16, c = "currentColor", w, h } = {}) {
  let t = fs
    .readFileSync(p, "utf8")
    .replace(/<\?xml[^>]*>/, "")
    .replace(/<title>[\s\S]*?<\/title>/, "")
  t = t.replace(/<svg([^>]*)>/, (_m, attrs) => {
    attrs = attrs.replace(/\s(width|height|style|class)="[^"]*"/g, "")
    if (w !== undefined) attrs = attrs.replace(/stroke-width="[^"]*"/, `stroke-width="${w}"`)
    if (!/\sfill=/.test(attrs)) attrs += ` fill="currentColor"`
    return `<svg${attrs} width="${s}" height="${h ?? s}" style="color:${c};flex:none;display:block">`
  })
  return t
}
const ui = (n, o = {}) => svgFile(path.join(HERE, "icons/ui", `${n}.svg`), { w: 1.75, ...o })
const brand = (n, o) => svgFile(path.join(HERE, "icons/brand", `${n}.svg`), o)
const ai = (n, o) => svgFile(path.join(HERE, "icons/ai", `${n}.svg`), o)
const asset = (n, o) => svgFile(path.join(PROVIDER_ASSETS, n), o)
const png = (n) =>
  `data:image/png;base64,${fs.readFileSync(path.join(PROVIDER_ASSETS, n)).toString("base64")}`

/* real captures (capture/capture.mjs, capture/review.mjs) */
const shot = (n) =>
  `data:image/png;base64,${fs.readFileSync(path.join(SHOTS, `${n}.png`)).toString("base64")}`
const shotMeta = (n) => JSON.parse(fs.readFileSync(path.join(SHOTS, `${n}.json`), "utf8"))
/* a captured popover (PNG with M px of transparent margin for its shadow), placed by its card's top-left corner */
function popoverImg(n, x, y, s = 1, extra = "") {
  const m = shotMeta(n)
  return `<img src="${shot(n)}" style="position:absolute;left:${x - m.M * s}px;top:${y - m.M * s}px;width:${(m.w + 2 * m.M) * s}px;${extra}">`
}
const bottomFade = (h = 90) =>
  `<div style="position:absolute;left:0;right:0;bottom:0;height:${h}px;background:linear-gradient(180deg,rgba(8,9,10,0),#08090A);z-index:50"></div>`

const stage = (id, body) => `<section class="stage" id="${id}">${body}</section>`

/* fade masks: b = bottom, r = right, br = both */
const fade = (kind, b = "58%", r = "72%") => {
  const mb = `linear-gradient(180deg,#000 ${b},transparent 100%)`
  const mr = `linear-gradient(90deg,#000 ${r},transparent 100%)`
  if (kind === "b") return `-webkit-mask-image:${mb};mask-image:${mb};`
  if (kind === "r") return `-webkit-mask-image:${mr};mask-image:${mr};`
  return `-webkit-mask-image:${mb},${mr};-webkit-mask-composite:source-in;mask-image:${mb},${mr};mask-composite:intersect;`
}

/* Linear-style status glyphs */
const st = {
  half: (c) =>
    `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25" fill="none" stroke="${c}" stroke-width="1.5"/><path d="M8 4a4 4 0 0 1 0 8z" fill="${c}"/></svg>`,
  three: (c) =>
    `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25" fill="none" stroke="${c}" stroke-width="1.5"/><path d="M8 4a4 4 0 1 1-4 4h4z" fill="${c}"/></svg>`,
  dashed: (c) =>
    `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="2.2 2.2"/></svg>`,
  done: (c) =>
    `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${c}"/><path d="M5 8.2l2 2 4-4.2" fill="none" stroke="#08090A" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  cross: (c) =>
    `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${c}"/><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" fill="none" stroke="#08090A" stroke-width="1.6" stroke-linecap="round"/></svg>`,
}

const css = `
:root{--sans:${SANS};--serif-t:${SERIF_T};--t1:#EDEEF0;--t2:#B4B8BF;--t3:#7F848C;--t4:#51555C;--ok:#6FBF7F;--tr:#A3C4A9;--dash:rgba(111,191,127,.55)}
*{box-sizing:border-box}
/* icons keep their size; overflowing text shrinks instead (data-fit) */
svg{flex-shrink:0}
html,body{background:transparent}
body{margin:0;padding:40px;font-family:var(--sans);-webkit-font-smoothing:antialiased;color:var(--t1);font-feature-settings:"cv11","ss01"}
.stage{position:relative;width:1440px;height:480px;overflow:hidden;border-radius:14px;background:#08090A;margin:0 0 40px;isolation:isolate}
.win{position:absolute;border-radius:16px;background:linear-gradient(180deg,#161718 0%,#121314 100%);border:1px solid rgba(255,255,255,.075);overflow:hidden}
.hdr{display:flex;align-items:center;gap:12px;height:54px;padding:0 24px;border-bottom:1px solid rgba(255,255,255,.06);font-size:15px;color:var(--t2)}
.crumb{color:var(--t4)}
.pill{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 14px;border-radius:999px;font-size:14px;color:var(--t2);border:1px solid rgba(255,255,255,.08);white-space:nowrap}
.pill.on{background:rgba(255,255,255,.075);border-color:rgba(255,255,255,.06);color:var(--t1)}
.tag{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border-radius:7px;background:rgba(255,255,255,.055);font-size:13px;color:var(--t2);white-space:nowrap}
.mono{font-family:'JetBrains Mono',monospace}
.serif{font-family:'Source Serif 4',Georgia,serif}
.row{display:flex;align-items:center;gap:12px}
.ml{margin-left:auto}
.dash{border:1.5px dashed var(--dash);border-radius:12px}
.toolbar{display:inline-flex;align-items:center;gap:2px;padding:5px;border-radius:12px;background:#1B1C1E;border:1px solid rgba(255,255,255,.09);box-shadow:0 12px 32px -8px rgba(0,0,0,.7)}
.tb{width:34px;height:34px;border-radius:8px;display:grid;place-items:center;color:var(--t3)}
.tb.on{background:rgba(255,255,255,.08);color:var(--t1)}
.tsep{width:1px;height:18px;background:rgba(255,255,255,.1);margin:0 4px}
.sel{background:rgba(111,191,127,.22);color:var(--t1);border-radius:2px}
.box{position:absolute;display:flex;align-items:center;gap:14px;height:62px;padding:0 22px;border-radius:12px;background:#111213;border:1px solid rgba(255,255,255,.09);font:500 15px/1 'JetBrains Mono',monospace;letter-spacing:.04em;color:var(--t2);text-transform:uppercase;white-space:nowrap}
.box .k{color:var(--t4)}
`

/* ========== 1. Custom AI Actions: real popovers, cascaded ========== */
const b1 = stage(
  "custom-actions",
  `
  ${popoverImg("dict", 92, 36, 1.06, "z-index:1;filter:brightness(.78)")}
  ${popoverImg("improve", 462, 82, 1.06, "z-index:2;filter:brightness(.9)")}
  ${popoverImg("sentence", 832, 128, 1.06, "z-index:3")}
  ${bottomFade(70)}
`,
)

/* ========== 2. Flashcards ========== */
const b2 = stage(
  "flashcards",
  `<img src="${shot("flashcards")}" style="position:absolute;inset:0;width:1440px;height:480px">`,
)

/* ========== 3. Bilingual / Translation only ========== */
const article = (bilingual) => `
  <div style="padding:30px 40px">
    <div style="font-size:26px;font-weight:600;letter-spacing:-.02em;line-height:34px">${bilingual ? "The Quiet Power of Reading Slowly" : T.article.title}</div>
    ${bilingual ? `<div style="font-size:22px;font-weight:500;line-height:32px;color:var(--tr);margin-top:4px">${T.article.title}</div>` : ""}
    ${[
      [
        "When we slow down, words stop being obstacles and start becoming places we can visit.",
        T.article.s[0],
      ],
      [
        "Every language you learn opens another door, and behind it, another way of seeing.",
        T.article.s[1],
      ],
      [
        "Slow reading is not inefficient. It lets you notice rhythm, and what is left unsaid.",
        T.article.s[2],
      ],
    ]
      .map(([en, zh]) =>
        bilingual
          ? `<div style="font-size:17px;line-height:28px;color:var(--t2);margin-top:20px">${en}</div><div style="font-size:17px;line-height:28px;color:var(--tr);margin-top:6px">${zh}</div>`
          : `<div style="font-size:17px;line-height:29px;color:var(--t2);margin-top:20px">${zh}</div>`,
      )
      .join("")}
    ${bilingual ? "" : `<div style="font-size:17px;line-height:29px;color:var(--t2);margin-top:20px">${T.article.extra}</div>`}
  </div>`
const b3 = stage(
  "bilingual",
  `
  <div class="win" style="left:104px;top:64px;width:604px;height:440px;${fade("b", "55%")}">
    <div class="hdr"><span class="crumb">medium.com</span><span class="crumb">›</span>Reading slowly<span class="pill on ml" style="height:30px">${X.bilingual}</span></div>
    ${article(true)}
  </div>
  <div class="win" style="left:732px;top:64px;width:604px;height:440px;${fade("b", "55%")}">
    <div class="hdr"><span class="crumb">medium.com</span><span class="crumb">›</span>Reading slowly<span class="pill on ml" style="height:30px">${X.translationOnly}</span></div>
    ${article(false)}
  </div>
`,
)

/* ========== 4. Selection translation ========== */
const selRect = { x: 465, y: 259, w: 325, h: 60 }
const b4 = stage(
  "selection",
  `
  <img src="${shot("sel-b")}" style="position:absolute;inset:0;width:1440px;height:480px">
  <div style="position:absolute;left:${selRect.x}px;top:${selRect.y}px;width:${selRect.w}px;height:${selRect.h}px;background:url(${shot("sel-a")}) -${selRect.x}px -${selRect.y}px / 1440px 480px no-repeat"></div>
`,
)

/* ========== 5. Context-aware: flow diagram ========== */
function connector(x1, y1, x2, y2) {
  const mx = (x1 + x2) / 2
  return `<path d="M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 - 8} ${y2}" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="1.5"/>
    <circle cx="${x1}" cy="${y1}" r="3.5" fill="#8A8F98"/>
    <path d="M${x2 - 9} ${y2 - 4.5} L${x2} ${y2} L${x2 - 9} ${y2 + 4.5} Z" fill="#8A8F98"/>`
}
const docIcon = ui("file-text", { s: 18, c: "var(--t3)" })
const paraIcon = ui("language", { s: 18, c: "var(--t3)" })
const ctxText = () =>
  `<span style="font:400 17px/1 var(--sans);letter-spacing:0;text-transform:none;color:var(--t1)">By noon the <span style="border-bottom:1.5px dashed var(--t3);padding-bottom:2px">bank</span> was packed.</span>`
const resultBox = (top, ok, [before, word, after]) =>
  `<div class="box" data-fit style="left:950px;top:${top}px;width:394px;overflow:hidden;text-transform:none;font-family:var(--sans);letter-spacing:0;font-size:18px;color:${ok ? "var(--t1)" : "var(--t2)"}">${ok ? st.done("#6FBF7F") : st.cross("#E0786C")}<span>${before}<span style="color:${ok ? "#8FD19C" : "#E8958B"};border-bottom:1.5px solid ${ok ? "rgba(111,191,127,.6)" : "rgba(224,120,108,.6)"};padding-bottom:2px">${word}</span>${after}</span></div>`
const llmBox = (top) =>
  `<div class="box" style="left:652px;top:${top}px;width:208px;justify-content:center"><span style="color:var(--t3)">${ui("sparkles", { s: 18 })}</span>LLM</div>`
const b5 = stage(
  "context",
  `
  <svg width="1440" height="480" style="position:absolute;inset:0">
    ${connector(596, 103, 652, 103)}
    ${connector(860, 103, 950, 103)}
    ${connector(596, 260, 652, 317)}
    ${connector(596, 373, 652, 317)}
    ${connector(860, 317, 950, 317)}
  </svg>
  <div class="mono" style="position:absolute;left:98px;top:46px;font-size:12px;letter-spacing:.12em;color:var(--t4)">${L.noCtx}</div>
  <div class="box" style="left:96px;top:72px;width:500px"><span class="k">${paraIcon}</span><span class="k">${L.text}</span>${ctxText()}</div>
  ${llmBox(72)}
  ${resultBox(72, false, T.ctx.wrong)}

  <div class="mono" style="position:absolute;left:98px;top:164px;font-size:12px;letter-spacing:.12em;color:var(--t4)">${L.withCtx}</div>
  <div class="dash" style="position:absolute;left:84px;top:190px;width:524px;height:140px"></div>
  <div class="win" style="left:96px;top:202px;width:500px;height:116px;border-radius:12px;background:#111213;border-color:rgba(255,255,255,.09);padding:18px 22px">
    <div class="row mono" style="gap:10px;font-size:13px;letter-spacing:.06em;color:var(--t4)">${docIcon}${L.page} · fishingfraser.com</div>
    <div class="row" style="gap:0;margin-top:14px;font-size:16px;line-height:22px"><span class="mono" style="width:86px;flex:none;font-size:12px;letter-spacing:.08em;color:var(--t4)">${L.title}</span><span style="color:var(--t1)">Best fishing spots on the Fraser River</span></div>
    <div class="row" style="gap:0;margin-top:8px;font-size:16px;line-height:22px;align-items:flex-start"><span class="mono" style="width:86px;flex:none;font-size:12px;line-height:22px;letter-spacing:.08em;color:var(--t4)">${L.summary}</span><span style="color:var(--t2)">Where to cast for salmon from the shore.</span></div>
  </div>
  <div class="box" style="left:96px;top:342px;width:500px"><span class="k">${paraIcon}</span><span class="k">${L.text}</span>${ctxText()}</div>
  ${llmBox(286)}
  ${resultBox(286, true, T.ctx.right)}
`,
)

/* ========== 6. Subtitles ========== */
const primeVideoIcon = `data:image/png;base64,${fs.readFileSync(path.join(REPO, "src/assets/icons/prime-video.png")).toString("base64")}`
const platforms = [
  [brand("youtube", { s: 19, c: "#FF0033" }), "YouTube", X.subAuto],
  [brand("netflix", { s: 19, c: "#E50914" }), "Netflix", X.subAuto],
  [brand("x", { s: 19, c: "#EDEEF0" }), "X", X.subManual],
  [brand("bilibili", { s: 19, c: "#00AEEC" }), "Bilibili", X.subAuto],
  [
    `<img src="${primeVideoIcon}" width="20" height="20" style="display:block;border-radius:22%">`,
    "Prime Video",
    X.subManual,
  ],
  [brand("udemy", { s: 19, c: "#A435F0" }), "Udemy", X.subManual],
  [brand("edx", { s: 26, c: "#EDEEF0" }), "edX", X.subManual],
]
const b6 = stage(
  "subtitles",
  `
  <div class="win" style="left:96px;top:56px;width:792px;height:392px;border-radius:14px">
    <div style="position:absolute;inset:0;background:linear-gradient(180deg,#1A1D21 0%,#15181B 55%,#101214 100%)"></div>
    <svg width="792" height="392" style="position:absolute;inset:0"><path d="M0 230 C 140 205, 230 236, 340 198 S 560 150, 792 214 V446 H0Z" fill="#14171A"/><path d="M0 280 C 170 248, 330 286, 470 250 S 650 226, 792 256 V446 H0Z" fill="#0F1113"/></svg>
    <span class="tag" style="position:absolute;right:16px;top:16px;background:rgba(0,0,0,.5)">${ui("badge-cc", { s: 14 })}English · ${T.tgtName}</span>
    <div style="position:absolute;left:0;right:0;top:232px;text-align:center">
      <div style="display:inline-block;background:rgba(0,0,0,.62);border-radius:8px;padding:9px 18px 10px">
        <div style="font-size:22px;line-height:31px;color:#fff;font-weight:500">Every great <span style="position:relative;border-bottom:2px solid #fff">journey<span class="win" style="position:absolute;left:50%;bottom:calc(100% + 14px);transform:translateX(-50%);width:250px;padding:14px 16px;text-align:left;border-radius:12px;background:#18191B;border-color:rgba(255,255,255,.1);overflow:visible">
          <span class="row" style="gap:10px"><span style="font-size:17px;font-weight:600">journey</span><span class="mono" style="font-size:12px;color:var(--t3)">/ˈdʒɜː.ni/</span><span class="ml" style="color:var(--t3)">${ui("volume", { s: 15 })}</span></span>
          <span style="display:block;font-size:15px;color:var(--t2);margin-top:6px;font-weight:400">${T.sub.def}</span>
        </span></span> starts with a single step.</div>
        <div style="font-size:19px;line-height:28px;color:#D9E6DB">${T.sub.line}</div>
      </div>
    </div>
    <div class="row" style="position:absolute;left:0;right:0;bottom:0;height:46px;padding:0 18px;gap:14px;background:linear-gradient(transparent,rgba(0,0,0,.45))">
      ${ui("player-play-filled", { s: 16, c: "#fff" })}<span class="mono" style="font-size:12px;color:rgba(255,255,255,.65)">4:12 / 11:05</span>
      <span style="flex:1;height:3px;border-radius:2px;background:rgba(255,255,255,.18);position:relative"><span style="position:absolute;left:0;top:0;bottom:0;width:38%;background:#fff;border-radius:2px"></span></span>
    </div>
  </div>
  <div class="win" style="left:924px;top:56px;width:420px;height:440px;${fade("b", "74%")}">
    <div class="hdr">${X.videoSubtitles}</div>
    <div style="padding:8px 10px">
      ${platforms
        .map(
          (
            [icon, name, mode],
            i,
          ) => `<div class="row" style="height:50px;padding:0 14px;border-radius:10px;${i === 0 ? "background:rgba(255,255,255,.05)" : ""}">
          <span style="width:38px;display:grid;place-items:center">${icon}</span>
          <span style="font-size:16px;color:var(--t1)">${name}</span>
          <span class="ml row" style="gap:6px;font-size:14px;color:var(--t2)">${mode}${ui("chevron-down", { s: 14, c: "var(--t4)" })}</span></div>`,
        )
        .join("")}
    </div>
  </div>
`,
)

/* ========== 7. PDF ========== */
function pdfPage(zh) {
  const P = zh
    ? T.pdf
    : {
        title: "Scaling Laws for Small Language Models",
        abs: "Abstract",
        absText:
          "We study language models from 125M to 1.3B parameters and find that loss falls as a power law of model size. We show how to choose a model size for a fixed compute budget.",
        sec: "1  Introduction",
        secText: "Larger models usually perform better, but how small models scale is less clear.",
        fig: "Figure 1: Training loss",
      }
  const ff = zh ? SERIF_T : `'Source Serif 4',Georgia,serif`
  const callout = "outline:1.5px dashed rgba(70,150,90,.75);outline-offset:5px;border-radius:4px"
  return `<div style="width:540px;height:420px;background:#E9E8E3;border-radius:6px;padding:30px 36px;color:#1d1d1d">
    <div data-fit style="font-family:${ff};font-size:21px;line-height:28px;font-weight:600;text-align:center;height:28px;white-space:nowrap;overflow:hidden">${P.title}</div>
    <div style="font-family:'Source Serif 4',serif;font-size:12px;line-height:16px;text-align:center;color:#555;margin-top:6px">Ada Lin · Ben Okafor · Chen Wei</div>
    <div style="font-family:${ff};font-size:13px;line-height:18px;font-weight:600;margin-top:16px">${P.abs}</div>
    <div data-fit style="font-family:${ff};font-size:12.5px;line-height:19px;color:#333;margin-top:4px;height:57px;overflow:hidden">${P.absText}</div>
    <div style="display:flex;gap:22px;margin-top:16px">
      <div style="flex:1">
        <div style="font-family:${ff};font-size:13px;line-height:18px;font-weight:600">${P.sec}</div>
        <div data-fit style="font-family:${ff};font-size:12.5px;line-height:19px;color:#333;margin-top:4px;height:57px;overflow:hidden">${P.secText}</div>
        <div style="margin-top:16px;padding:6px 0;position:relative;${callout}"><div style="font-family:'Source Serif 4',serif;font-style:italic;font-size:17px;text-align:center">L(N) = (N<sub style="font-size:10px">c</sub> / N)<sup style="font-size:10px">α</sup></div><span style="position:absolute;right:2px;top:9px;font:12px 'Source Serif 4',serif">(2)</span></div>
      </div>
      <div style="flex:1">
        <div style="${callout}">
          <svg width="214" height="104" viewBox="0 0 214 104" style="display:block"><rect x=".5" y=".5" width="213" height="103" fill="none" stroke="rgba(0,0,0,.28)"/>
            <path d="M10 16 C 46 62, 100 76, 204 86" fill="none" stroke="#3C6FD1" stroke-width="1.6"/><path d="M10 30 C 52 72, 112 84, 204 93" fill="none" stroke="#D9773A" stroke-width="1.6"/></svg>
        </div>
        <div style="font-family:${ff};font-size:11px;color:#555;margin-top:8px">${P.fig}</div>
      </div>
    </div>
  </div>`
}
const b7 = stage(
  "pdf",
  `
  <div class="win" style="left:96px;top:56px;width:1248px;height:460px;${fade("b", "62%")}">
    <div class="hdr">${ui("file-type-pdf", { s: 18, c: "var(--t3)" })}<span class="crumb">${W.pdfTranslation}</span><span class="crumb">›</span>scaling-laws.pdf
      <span class="ml row" style="gap:8px"><span class="pill on" style="height:30px">${W.sideBySide}</span><span class="pill" style="height:30px">${W.pdfTranslationOnly}</span>
      <span class="pill" style="height:30px;margin-left:8px">${ui("download", { s: 15 })}${W.download}</span></span></div>
    <div style="display:flex;gap:28px;justify-content:center;padding-top:26px">${pdfPage(false)}${pdfPage(true)}</div>
  </div>
`,
)

/* ========== 8. EPUB ========== */
const chapters = ["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4", "Chapter 5", "Chapter 6"]
const b8 = stage(
  "epub",
  `
  <div class="win" style="left:96px;top:56px;width:1248px;height:460px;${fade("b", "60%")}">
    <div class="hdr"><span class="crumb">${W.ebooks}</span><span class="crumb">›</span>Pride and Prejudice
      <span class="ml row" style="gap:10px"><span class="mono" style="font-size:13px;color:var(--t3)">34%</span><span class="pill on" style="height:30px">${X.bilingual}</span></span></div>
    <div style="position:absolute;left:0;top:54px;bottom:0;width:260px;border-right:1px solid rgba(255,255,255,.06);padding:22px 14px">
      <div class="row" style="padding:0 10px;gap:14px">
        <div style="width:44px;height:64px;border-radius:3px 5px 5px 3px;background:linear-gradient(160deg,#2F4A3D,#18241E);box-shadow:inset 2px 0 0 rgba(0,0,0,.3),0 0 0 1px rgba(255,255,255,.06);padding:8px 6px;font:600 6.5px/8px 'Source Serif 4',serif;color:rgba(255,255,255,.8)">Pride and Prejudice</div>
        <div><div style="font-size:16px;color:var(--t1)">Pride and Prejudice</div><div style="font-size:13px;color:var(--t3);margin-top:4px">Jane Austen</div></div>
      </div>
      <div style="font-size:13px;color:var(--t4);margin:22px 10px 8px">${W.toc}</div>
      ${chapters
        .map(
          (c, i) =>
            `<div style="padding:9px 10px;border-radius:8px;font-size:15px;color:${i === 0 ? "var(--t1)" : "var(--t2)"};${i === 0 ? "background:rgba(255,255,255,.05);" : ""}opacity:${1 - i * 0.12}">${c}</div>`,
        )
        .join("")}
    </div>
    <div style="position:absolute;left:260px;right:0;top:54px;bottom:0;padding:34px 0 0 64px">
      <div style="width:600px">
        <div class="serif" style="font-size:13px;letter-spacing:.22em;color:var(--t4);text-transform:uppercase">Chapter I</div>
        <div class="serif" style="font-size:20px;line-height:33px;color:var(--t1);margin-top:18px">It is a truth universally <span class="sel" style="background:rgba(111,191,127,.28)">acknowledged</span>, that a single man in possession of a good fortune, must be in want of a wife.</div>
        <div style="font-family:var(--serif-t);font-size:18px;line-height:31px;color:var(--tr);margin-top:8px">${T.epub[0]}</div>
        <div class="serif" style="font-size:20px;line-height:33px;color:var(--t2);margin-top:22px">However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families…</div>
        <div style="font-family:var(--serif-t);font-size:18px;line-height:31px;color:var(--tr);margin-top:8px">${T.epub[1]}</div>
      </div>
    </div>
  </div>
  ${popoverImg("epub", 838, 118, 1, "z-index:5")}
  ${bottomFade(70)}
`,
)

/* ========== 9. TTS ========== */
function wave(n, w, h, played) {
  let s = ""
  const bw = w / n
  for (let i = 0; i < n; i++) {
    const v =
      0.2 +
      0.8 * Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.21 + 1) * (0.6 + 0.4 * Math.sin(i * 1.7)))
    const bh = Math.max(3, v * h)
    s += `<rect x="${(i * bw).toFixed(1)}" y="${((h - bh) / 2).toFixed(1)}" width="${(bw * 0.5).toFixed(1)}" height="${bh.toFixed(1)}" rx="1.2" fill="${i / n < played ? "#EDEEF0" : "rgba(255,255,255,.18)"}"/>`
  }
  return `<svg width="${w}" height="${h}" style="display:block">${s}</svg>`
}
const voices = [
  ["EN", "English", "Ava", "en-US", true],
  ["中", "简体中文", "Xiaoxiao", "zh-CN"],
  ["日", "日本語", "Nanami", "ja-JP"],
  ["한", "한국어", "SunHi", "ko-KR"],
  ["ES", "Español", "Elvira", "es-ES"],
  ["FR", "Français", "Denise", "fr-FR"],
]
const b9 = stage(
  "tts",
  `
  <div class="win" style="left:96px;top:64px;width:1248px;height:440px;${fade("b", "70%")}">
    <div style="position:absolute;left:0;top:0;bottom:0;width:740px;border-right:1px solid rgba(255,255,255,.06)">
      <div class="hdr"><span class="crumb">medium.com</span><span class="crumb">›</span>Tuning your ear</div>
      <div class="row" style="margin:24px 40px 0;padding:10px 14px;border-radius:12px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);gap:14px">
        <span style="width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:#EDEEF0">${ui("player-pause-filled", { s: 15, c: "#111" })}</span>
        ${wave(56, 430, 30, 0.42)}
        <span class="mono ml" style="font-size:12.5px;color:var(--t3)">0:07</span><span class="tag mono" style="font-size:12px">1.0×</span>
      </div>
      <div style="padding:26px 40px 0;font-size:21px;line-height:37px;color:var(--t4)">
        <span style="color:var(--t3)">Learning a language is like tuning an instrument.</span>
        <span style="color:var(--t1);background:rgba(255,255,255,.06);border-radius:4px;box-shadow:0 0 0 3px rgba(255,255,255,.06)">Every day you listen, your ear gets a little sharper,</span>
        and words that once blurred together begin to stand apart.
        <div style="margin-top:20px;opacity:.6">Listen to the same sentence twice, then say it yourself.</div>
      </div>
    </div>
    <div style="position:absolute;left:740px;right:0;top:0;bottom:0">
      <div class="hdr">${L.voices}<span class="ml" style="font-size:13px;color:var(--t3)">${L.voicesMeta}</span></div>
      <div style="padding:8px 10px">
        ${voices
          .map(
            (
              [b, lang, v, code, on],
              i,
            ) => `<div class="row" style="height:50px;padding:0 14px;border-radius:10px;${on ? "background:rgba(255,255,255,.05);" : ""}opacity:${1 - i * 0.1}">
          <span style="width:28px;height:28px;border-radius:7px;display:grid;place-items:center;font-size:12px;font-weight:600;background:rgba(255,255,255,.055);color:var(--t2)">${b}</span>
          <span style="font-size:16px;color:var(--t1);width:104px">${lang}</span>
          <span style="font-size:15px;color:var(--t2)">${v}</span>
          <span class="mono ml" style="font-size:12px;color:var(--t4)">${code}</span></div>`,
          )
          .join("")}
      </div>
    </div>
  </div>
`,
)

/* ========== 10. Providers ========== */
const providerCards = [
  ["png", "read-frog-provider.png", L.builtInAi, L.ready, "ok"],
  ["ai", "openai", "OpenAI", L.connected, "ok"],
  ["ai", "claude-color", "Anthropic", L.connected, "ok"],
  ["ai", "gemini-color", "Gemini", X.apiKey],
  ["ai", "deepseek-color", "DeepSeek", L.connected, "ok"],
  ["ai", "google-color", "Google Translate", L.free],
  ["ai", "microsoft-color", "Microsoft Translator", L.free],
  ["asset", "deeplx-dark.svg", "DeepLX", L.free],
  ["ai", "grok", "xAI Grok", X.apiKey],
  ["ai", "openrouter", "OpenRouter", X.apiKey],
  ["ai", "ollama", "Ollama", L.local],
  ["ai", "mistral-color", "Mistral", X.apiKey],
  ["ai", "groq", "Groq", X.apiKey],
  ["ai", "azure-color", "Azure OpenAI", X.apiKey],
  ["ai", "bedrock-color", "Amazon Bedrock", X.apiKey],
  ["ai", "siliconcloud-color", "SiliconFlow", X.apiKey],
  ["ai", "moonshot", "Moonshot", X.apiKey],
  ["ai", "volcengine-color", "Volcengine", X.apiKey],
  ["ai", "bailian-color", "Bailian", X.apiKey],
  ["ai", "perplexity-color", "Perplexity", X.apiKey],
  ["ai", "minimax-color", "MiniMax", X.apiKey],
  ["ai", "together-color", "Together AI", X.apiKey],
  ["ai", "fireworks-color", "Fireworks", X.apiKey],
  ["ai", "cohere-color", "Cohere", X.apiKey],
  ["ai", "cerebras-color", "Cerebras", X.apiKey],
  ["ai", "deepinfra-color", "DeepInfra", X.apiKey],
  ["ai", "huggingface-color", "Hugging Face", X.apiKey],
  ["ai", "replicate", "Replicate", X.apiKey],
  ["asset", "ifapi-dark.svg", "IF API", X.apiKey],
  ["png", "jalapeno-cloud.png", "Jalapeno Cloud", X.apiKey],
]
const logo = (kind, n) =>
  kind === "png"
    ? `<img src="${png(n)}" width="26" height="26" style="display:block;border-radius:6px">`
    : kind === "asset"
      ? asset(n, { s: 26, c: "#EDEEF0" })
      : ai(n, { s: 26, c: "#EDEEF0" })
const b10 = stage(
  "providers",
  `
  <div class="win" style="left:96px;top:56px;width:1400px;height:460px;${fade("br", "64%", "74%")}">
    <div class="hdr"><span class="crumb">${X.settings}</span><span class="crumb">›</span>${X.apiProviders}
      <span class="ml row" style="gap:8px;margin-right:110px;height:32px;width:260px;padding:0 12px;border-radius:9px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);font-size:14px;color:var(--t4)">${L.search}</span></div>
    <div style="display:grid;grid-template-columns:repeat(6,232px);gap:12px;padding:22px 24px">
      ${providerCards
        .map(
          ([
            kind,
            n,
            name,
            sub,
            ok,
          ]) => `<div class="row" style="height:74px;padding:0 18px;border-radius:12px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.07);gap:14px">
          ${logo(kind, n)}<div style="min-width:0"><div style="font-size:15.5px;color:var(--t1);white-space:nowrap">${name}</div>
          <div class="row" style="gap:6px;font-size:13px;color:${ok ? "var(--t2)" : "var(--t3)"};margin-top:4px">${ok ? `<span style="width:7px;height:7px;border-radius:50%;background:var(--ok)"></span>` : ""}${sub}</div></div></div>`,
        )
        .join("")}
    </div>
  </div>
`,
)

/* ========== 11. Annotation mode (real capture) ========== */
const b11 = stage(
  "annotation",
  `<img src="${shot("annotate")}" style="position:absolute;inset:0;width:1440px;height:480px">`,
)

const html = `<!doctype html><html lang="${loc.lang}"><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=block" rel="stylesheet">
<style>${css}</style></head><body>
${b1}${b2}${b3}${b4}${b5}${b6}${b7}${b8}${b9}${b10}${b11}
<script>
// Text marked data-fit shrinks until it fits its box, the way PDF translation fits text into the
// original block. Translations differ in length, so this keeps every language inside the layout.
// Each run starts again from the design size, so running it twice gives the same result.
// Returns the texts that still overflow at the smallest size (70%).
window.__fit = () => {
  const still = []
  for (const el of document.querySelectorAll("[data-fit]")) {
    if (!el.dataset.fitSize) {
      const cs = getComputedStyle(el)
      el.dataset.fitSize = parseFloat(cs.fontSize)
      el.dataset.fitLineHeight = parseFloat(cs.lineHeight)
    }
    const design = Number(el.dataset.fitSize)
    const ratio = Number(el.dataset.fitLineHeight) / design
    const setSize = (px) => {
      el.style.fontSize = px + "px"
      if (ratio) el.style.lineHeight = px * ratio + "px"
    }
    const overflows = () => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
    let size = design
    setSize(size)
    while (overflows() && size - 0.25 >= design * 0.7) setSize((size -= 0.25))
    if (overflows()) still.push(el.textContent.trim().slice(0, 60))
  }
  return still
}
document.fonts.ready.then(() => {
  for (const text of window.__fit()) console.warn("still overflows:", text)
})
</script>
</body></html>`
fs.mkdirSync(WORK, { recursive: true })
fs.writeFileSync(path.join(WORK, `banners-${LOC}.html`), html)
console.log("built", path.relative(REPO, path.join(WORK, `banners-${LOC}.html`)))
