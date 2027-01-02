import { escapeLayoutLiteral, formatFieldRef } from "@read-frog/layout-engine/contract"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"

// The word list of "Sentence Analysis (with Vocabulary)": the words the
// model picked from the sentence, each with a trigger that saves it the way
// the Dictionary saves (`action.save`), wherever the reader has the Dictionary
// save to. A template cannot name a Notebase: every reader has their own.
//
// Bundled into every entrypoint through the config constants: only the
// dependency-free `contract` and `presets` subpaths may be imported here.

// The words field of the preset, and of copies of it, by its id.
export const SENTENCE_ANALYSIS_WORDS_ID_RE = /(?:^|-)sentence-analysis-words$/

const WORD_LIST_CSS = `.rf-words{margin-top:14px;padding-top:10px;border-top:1px solid var(--rf-border)}
.rf-words-title{margin:0 0 4px;font-size:13px;font-weight:600}
.rf-words-title small,.rf-word small{font-size:12px;font-weight:400;color:var(--rf-muted-foreground)}
.rf-word{display:flex;align-items:center;gap:8px;padding:6px 0;font-size:14px;line-height:20px}
.rf-word span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rf-words-all{display:flex;justify-content:flex-end;margin-top:4px;padding-top:10px;border-top:1px solid var(--rf-border)}`

/**
 * The words field `wordsFieldName` (a JSON list of `{ word, pos, meaning }`)
 * as rows under `title`, to go after a card. Nothing shows until the field
 * holds a word, so an answer that got the list wrong still shows the card.
 */
export function buildWordListLayout(wordsFieldName: string, title: string): string {
  const dictionary = `${BUILT_IN_DICTIONARY_ACTION_ID}-`
  return [
    "<style>",
    WORD_LIST_CSS,
    "</style>",
    // Only the items that name a word: a row has nothing to save without one.
    `{%- assign rf_words = ${formatFieldRef(wordsFieldName)} | parse_json | where_exp: "item", "item.word != blank" -%}`,
    `{%- if rf_words.first %}`,
    `<div class="rf-words" data-rf-key="rf-words">`,
    `<p class="rf-words-title">${escapeLayoutLiteral(title)} <small>· {{ rf_words | size }}</small></p>`,
    `{%- for item in rf_words %}`,
    `{%- assign save = "action.save" | action: action: "${BUILT_IN_DICTIONARY_ACTION_ID}", ${dictionary}term: item.word, ${dictionary}part-of-speech: item.pos, ${dictionary}definition: item.meaning, ${dictionary}context: ctx.selection %}`,
    `<div class="rf-word" data-rf-key="rf-word-{{ forloop.index }}"><input data-call-pick="{{ save }}" data-call-group="rf-words" aria-label="{{ item.word }}"><b dir="auto">{{ item.word }}</b><small dir="auto">{{ item.pos }}</small><span dir="{{ ctx.targetDir }}">{{ item.meaning }}</span><button type="button" data-call="{{ save }}" data-call-group="rf-words"></button></div>`,
    `{%- endfor %}`,
    `<div class="rf-words-all"><button type="button" data-call-all="rf-words"></button></div>`,
    `</div>`,
    `{%- endif %}`,
    "",
  ].join("\n")
}
