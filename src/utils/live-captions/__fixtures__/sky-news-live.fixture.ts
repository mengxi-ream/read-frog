import type { ReplayEvent } from "../replay"

/**
 * A real recognizer stream recorded from a Sky News live broadcast (en-US), kept
 * for replaying the overlay without spending transcription minutes. Two run-on
 * utterances whose finals arrive ~20 s apart: the case where one line used to
 * grow for a whole paragraph with no translation until the end.
 */
export const SKY_NEWS_LIVE_REPLAY: ReplayEvent[] = [
  { atMs: 6215, kind: "partial", text: "hello well you've" },
  {
    atMs: 8258,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with",
  },
  {
    atMs: 10354,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so",
  },
  {
    atMs: 12401,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show",
  },
  {
    atMs: 14473,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia",
  },
  {
    atMs: 16534,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia sleigh from the sun very good morning to you",
  },
  {
    atMs: 18634,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia sleigh from the sun very good morning to you sophia we'll be chatting to you in just",
  },
  {
    atMs: 20710,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia sleigh from the sun very good morning to you sophia we'll be chatting to you in just a moment",
  },
  {
    atMs: 22724,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia sleigh from the sun very good morning to you sophia we'll be chatting to you in just a moment but first let's start with the plans to bring in new",
  },
  {
    atMs: 24736,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia sleigh from the sun very good morning to you sophia we'll be chatting to you in just a moment but first let's start with the plans to bring in new ways to fund the BBC we heard from the business",
  },
  {
    atMs: 26758,
    kind: "partial",
    text: "hello well you've just been watching sunday morning this week with ava santina evans so we're going to take a look back now at the show and to help me do that i'm joined by sophia sleigh from the sun very good morning to you sophia we'll be chatting to you in just a moment but first let's start with the plans to bring in new ways to fund the BBC we heard from the business secretary jonathan reynolds and reform",
  },
  {
    atMs: 28776,
    kind: "final",
    text: "Hello. Well, you've just been watching Sunday Morning this week with Ava Santina Evans. So we're going to take a look back now at the show. And to help me do that, I'm joined by Sophia Sleigh from The Sun. Very good morning to you, Sophia. We'll be chatting to you in just a moment. But first, let's start with the plans to bring in new ways to fund the BBC. We heard from the business secretary, Jonathan Reynolds and reforms Robert Jenrick.",
  },
  { atMs: 30787, kind: "partial", text: "the key issue for the BBC is" },
  {
    atMs: 32802,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about",
  },
  {
    atMs: 34826,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the",
  },
  {
    atMs: 36843,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population",
  },
  {
    atMs: 38861,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that",
  },
  {
    atMs: 40881,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put",
  },
  {
    atMs: 42907,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then",
  },
  {
    atMs: 44927,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution",
  },
  {
    atMs: 46953,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution of the BBC i mean that both in",
  },
  {
    atMs: 48975,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution of the BBC i mean that both in what it means for the creative industries in the",
  },
  {
    atMs: 50998,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution of the BBC i mean that both in what it means for the creative industries in the UK but also the products that we that we",
  },
  {
    atMs: 53037,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution of the BBC i mean that both in what it means for the creative industries in the UK but also the products that we that we trade around the world so we're committed",
  },
  {
    atMs: 55133,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution of the BBC i mean that both in what it means for the creative industries in the UK but also the products that we that we trade around the world so we're committed to property funding the BC",
  },
  {
    atMs: 57224,
    kind: "partial",
    text: "the key issue for the BBC is more people use it than pay for it so about 94% of the population gets something out of the BC about 80% of the population pay for it we've got to think about that for the long term future but i would also say so put it on a household levy maybe then not underestimate the economic contribution of the BBC i mean that both in what it means for the creative industries in the UK but also the products that we that we trade around the world so we're committed to property funding the BC the announcement on this will will come fairly soon",
  },
  {
    atMs: 59315,
    kind: "final",
    text: "The key issue for the BBC is more people use it than pay for it. So about 94% of the population gets something out of the BBC. About 80% of the population pay for it. We've got to think about that for the long term future. But I would also say so put it on a household levy. Maybe then not underestimate the economic contribution of the BBC. I mean that both in what it means for the creative industries in the UK, but also the products that we that we trade around the world. So we're committed to property funding the BC. The announcement on this will will come fairly soon.",
  },
]
