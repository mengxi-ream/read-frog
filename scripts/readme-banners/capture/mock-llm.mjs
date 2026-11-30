// OpenAI-compatible mock: answers the built-in actions and annotation glosses with fixed,
// realistic output for one README language. Field names follow the extension's interface
// language, as the real templates do. Usage: LOC=ja node mock-llm.mjs
import http from "node:http"
import { MOCK_LLM_PORT } from "../config.mjs"
import { locale } from "../locales.mjs"

const LOC = process.env.LOC || "en"
const loc = locale(LOC)
const { T } = loc
const F = loc.ext.dictFields,
  SA = loc.ext.saFields,
  IW = loc.ext.iwFields
const J = (a) => JSON.stringify(a)

const dict = (term, phonetic, sentence, inSentence, t, difficulty) => ({
  [F.Term]: term,
  [F.Phonetic]: phonetic,
  [F.PartOfSpeech]: t.pos,
  [F.Sentence]: sentence,
  [F.SentenceTerm]: J([{ text: inSentence }]),
  [F.Definition]: t.def,
  [F.SentenceTranslation]: t.tr,
  [F.MemoryTips]: t.tips,
  [F.Difficulty]: difficulty,
})
const R = {
  dictEphemeral: dict(
    "ephemeral",
    "/ɪˈfem.ər.əl/",
    "Fame on the internet is often ephemeral, gone before the next scroll.",
    "ephemeral",
    T.dictE,
    "C1",
  ),
  dictAcknowledged: dict(
    "acknowledge",
    "/əkˈnɒl.ɪdʒ/",
    "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
    "acknowledged",
    T.dictA,
    "B2",
  ),
  sentence: {
    [SA.Annotations]: J([
      {
        text: "Only when the fog lifted",
        type: "adverbial",
        form: "clause",
        sense: "time",
        obstacle: "fronting",
        restore: "we saw how far we had climbed only when the fog lifted",
      },
      { text: "when", type: "connector" },
      { text: "the fog", type: "subject" },
      { text: "lifted", type: "predicate" },
      { text: "did", type: "predicate", obstacle: "inversion" },
      { text: "we", type: "subject" },
      { text: "see", type: "predicate", obstacle: "split" },
      { text: "how far we had climbed", type: "object", form: "clause", head: "see" },
      { text: "how far", type: "connector" },
      { text: "had climbed", type: "predicate" },
    ]),
    [SA.Translation]: T.sentence,
  },
  improve: {
    [IW.Setting]: T.improve.setting,
    [IW.Annotations]: J(
      [
        ["I has went", "I went", "grammar"],
        ["borrow", "borrowed", "grammar"],
        ["three book", "three books", "grammar"],
        ["very much interesting", "really interesting", "unnatural"],
      ].map(([text, fix, type], i) => ({
        text,
        fix,
        type,
        tag: T.improve.notes[i][0],
        note: T.improve.notes[i][1],
      })),
    ),
    [IW.Improved]:
      "I went to the library yesterday and borrowed three books. They are all really interesting.",
    [IW.Summary]: T.improve.summary,
  },
}

// Which action asked: told apart by the field names its prompt lists, which are in the
// interface language; anything else is a translation (an annotation gloss).
function pick(body) {
  const msgs = body.messages || []
  const text = msgs
    .map((m) => (typeof m.content === "string" ? m.content : J(m.content)))
    .join("\n")
  if (text.includes(IW.Improved)) return R.improve
  if (
    text.includes(SA.Annotations) &&
    text.includes(SA.Translation) &&
    !text.includes(F.MemoryTips)
  )
    return R.sentence
  if (text.includes(F.MemoryTips))
    return /acknowledged/.test(text) ? R.dictAcknowledged : R.dictEphemeral
  const last = msgs.at(-1)?.content
  const lastText = typeof last === "string" ? last : J(last)
  for (const w of ["faint aroma", "serene", "hauling", "drifted"])
    if (lastText.includes(w)) return { __raw: T.gloss[w] }
  return { __raw: "…" }
}

http
  .createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*")
    res.setHeader("access-control-allow-headers", "*")
    if (req.method === "OPTIONS") {
      res.end()
      return
    }
    let raw = ""
    req.on("data", (c) => (raw += c))
    req.on("end", () => {
      let body = {}
      try {
        body = JSON.parse(raw || "{}")
      } catch {}
      if (!req.url.includes("chat/completions")) {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(J({ data: [{ id: "mock" }] }))
        return
      }
      const picked = pick(body)
      const content = picked.__raw ?? J(picked)
      const base = { id: "chatcmpl-mock", created: Math.floor(Date.now() / 1000), model: "mock" }
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(
          J({
            ...base,
            object: "chat.completion",
            choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }),
        )
        return
      }
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      })
      const chunks = content.match(/[\s\S]{1,24}/g)
      let i = 0
      const send = (o) => res.write(`data: ${J(o)}\n\n`)
      send({
        ...base,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }],
      })
      const t = setInterval(() => {
        if (i < chunks.length) {
          send({
            ...base,
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: { content: chunks[i++] }, finish_reason: null }],
          })
          return
        }
        clearInterval(t)
        send({
          ...base,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        })
        res.write("data: [DONE]\n\n")
        res.end()
      }, 8)
      res.on("close", () => clearInterval(t))
    })
  })
  .listen(MOCK_LLM_PORT, () => console.log(`mock LLM ready on ${MOCK_LLM_PORT}`))
