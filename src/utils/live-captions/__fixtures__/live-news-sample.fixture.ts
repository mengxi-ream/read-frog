import type { RecordedTranscript } from "./types"

/**
 * A real recognizer stream recorded off a live news broadcast (en-US): 36 s of
 * one continuous run-on utterance, the recognizer told to translate so every
 * partial carries Azure's built-in zh-Hans. Kept for replaying the overlay and
 * for comparing the two in-house pipelines against Azure built-in with no
 * minutes spent. One speaker, no final-cut until the stream ends — the case a
 * single line used to grow for a whole paragraph before any translation showed.
 */
export const LIVE_NEWS_SAMPLE_REPLAY: RecordedTranscript[] = [
  { atMs: 5720, kind: "partial", text: "you know", translation: "你知道的" },
  { atMs: 6613, kind: "partial", text: "you know to to sort of", translation: "你知道，应该有点" },
  {
    atMs: 7123,
    kind: "partial",
    text: "you know to to sort of have have",
    translation: "你知道要有点什么",
  },
  {
    atMs: 7612,
    kind: "partial",
    text: "you know to to sort of have have his enemies",
    translation: "你知道要有敌人",
  },
  {
    atMs: 8618,
    kind: "partial",
    text: "you know to to sort of have have his enemies conven",
    translation: "你知道要让敌人聚在一起",
  },
  {
    atMs: 9123,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently",
    translation: "你知道要让他的敌人恰到好处",
  },
  {
    atMs: 10120,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently",
    translation: "你知道要让敌人恰到好处地出现",
  },
  {
    atMs: 11139,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after",
    translation: "你知道要让他的敌人在几天后方便地死去",
  },
  {
    atMs: 13640,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after",
    translation: "你知道要让他的敌人在之后好几天、更方便地死去",
  },
  {
    atMs: 14138,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a",
    translation: "你知道，要让他的敌人恰好在天后一天又一天地死去",
  },
  {
    atMs: 14660,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation",
    translation: "你知道要让敌人在一场对峙后方便地连续数天死去",
  },
  {
    atMs: 16153,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and",
    translation: "你知道要让他的敌人在对峙后好几天都恰好死去，然后",
  },
  {
    atMs: 18160,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i",
    translation: "你知道，那就是让他的敌人在一场对峙后，方便地连续几天死去，我也知道",
  },
  {
    atMs: 18639,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't",
    translation: "你知道，他会让敌人在一场对峙后方便地连续死去，而我不会这么做",
  },
  {
    atMs: 19664,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm",
    translation: "你知道，他会让敌人在一场对峙后好几天地死去，而我——我——我显然不在乎",
  },
  {
    atMs: 20178,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not",
    translation: "你知道，他会让敌人在一场对峙后好几天就这么死去，而我——我——我显然不是——我不是",
  },
  {
    atMs: 20667,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune",
    translation:
      "你知道，他会让敌人在一场对峙后，方便地日复一日地死去，而我，我显然不是，我不是幸运的",
  },
  {
    atMs: 21209,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller",
    translation:
      "你知道，他会让敌人在一场对峙后方便地日复一日地死去，而我——我当然不行——我不是算命师",
  },
  {
    atMs: 21664,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspond",
    translation: "你知道，他会让敌人在一场对峙后好几天就这么死去，而我，我，我显然不是算命师，通信",
  },
  {
    atMs: 22200,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see",
    translation:
      "你知道，那就是让敌人在一场对峙后，方便地日复一日地死去，而我，我，我显然不是算命员，我很想看看",
  },
  {
    atMs: 22586,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see",
    translation:
      "你知道，那就是让敌人在一场对峙后，方便地日复一日地死去，而我，我，我显然不是算命员，我很想看看",
  },
  {
    atMs: 23215,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say",
    translation:
      "你知道，让他的敌人在一场对峙后方便地日复一日地死去，而我，我，我，我当然不——我不是算命记者，我很想看看，我很想说清楚",
  },
  {
    atMs: 23698,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how",
    translation:
      "你知道，他会让敌人在一场对峙后好几天就这么“方便地”死去，而我——我当然不——我不是算命记者，我很想看看，我很想说清楚是怎么回事",
  },
  {
    atMs: 24713,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine",
    translation:
      "你知道，让他的敌人在一场对峙后一天又一天地死去，我我当然不确定，我不是算命记者，我很想看看，我很想说乌克兰是怎么回事",
  },
  {
    atMs: 25725,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is",
    translation:
      "你知道，他的敌人总是在一场对峙后，方便地日复一日地死去，而我，我当然不，我不是算命记者，我很想看看，我很想说说乌克兰现在是什么样子",
  },
  {
    atMs: 26246,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude",
    translation:
      "你知道，他会让自己的敌人在一场对峙后好几天就这么方便地死去，而我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局",
  },
  {
    atMs: 26701,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously",
    translation:
      "你知道，那就是让他的敌人在一场对峙后，方便地日复一日地死去，而我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然",
  },
  {
    atMs: 27255,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is",
    translation:
      "你知道，让他的敌人在一场对峙后方便地日复一日地死去，而我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这是",
  },
  {
    atMs: 27739,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of",
    translation:
      "你知道，他会让敌人在一场对峙后方便地日复一日地死去，而我，我当然不算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这还在前面",
  },
  {
    atMs: 28266,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G",
    translation:
      "你知道，他会让敌人在一场对峙后好几天又一天地死去，我当然不清楚，我不是算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这比G还要早",
  },
  {
    atMs: 28772,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20",
    translation:
      "你知道，他会让自己的敌人在对峙后一天又一天地死去，而我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这比G20还早",
  },
  {
    atMs: 29754,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham",
    translation:
      "你知道，他会让敌人在一场对峙后方便地日复一日地死去，我当然不算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这比G20伯纳姆会议还要早",
  },
  {
    atMs: 30328,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying",
    translation:
      "你知道，那就是让他的敌人在一场对峙后方便地日复一日地死去，而我——我当然不——我不是算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这比G20会议还要早，伯纳姆的飞行",
  },
  {
    atMs: 31228,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out",
    translation:
      "你知道，那就是让他的敌人在一场对峙后方便地日复一日地死去，我当然不行，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这比G20会议还早，伯纳姆的行动还要好",
  },
  {
    atMs: 31827,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america",
    translation:
      "你知道，他会让敌人在一场对峙后好几天又一天地死去，而我——我当然不——我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这是在G20峰会之前，伯纳姆飞往美国",
  },
  {
    atMs: 32240,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on",
    translation:
      "你知道，那就是让他的敌人在一场对峙后方便地日复一日地死去，而我当然不算什么，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这发生在G20会议之前，伯纳姆飞往美国",
  },
  {
    atMs: 33301,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on",
    translation:
      "你知道，他会让自己的敌人在一场对峙后，方便地在一天又一天地死去，而我——我当然不——我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这已经在G20会议之前，伯纳姆飞往美国",
  },
  {
    atMs: 33761,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on",
    translation:
      "你知道，他会让自己的敌人在一场对峙后方便地日复一日地死去，而我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这已经是在G20之前，伯纳姆飞往美国，继续下去",
  },
  {
    atMs: 34337,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on sunday",
    translation:
      "你知道，那就是让他的敌人在一场对峙后方便地日复一日地死去，我——我当然不——我不是算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这是在G20会议之前，伯纳姆将于周日飞往美国",
  },
  {
    atMs: 34778,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on sunday and",
    translation:
      "你知道，他会让自己的敌人在一场对峙后，方便地日复一日地死去，而我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这是在G20会议之前，伯纳姆将在周日飞往美国",
  },
  {
    atMs: 35289,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on sunday and he he",
    translation:
      "你知道，他会让自己的敌人在一场对峙后，方便地在一天又一天地死去，而我，我，我当然不，我不是算命记者，我很想知道，我很想知道乌克兰最终会如何结局，但显然这已经在G20峰会之前，伯纳姆将于周日飞往美国，而他",
  },
  {
    atMs: 35746,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on sunday and he he done an interview",
    translation:
      "你知道，那就是让他的敌人在一场对峙后，方便地日复一日地死去，我当然不清楚，我不是算命记者，我很想知道，我很想知道乌克兰将如何结局，但显然这是在G20会议之前，伯纳姆周日飞往美国，他接受了一次采访",
  },
  {
    atMs: 36310,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on sunday and he he done an interview with the tele",
    translation:
      "你知道，他会让自己的敌人在一场对峙后方便地日复一日地死去，我当然不算，我不是算命家记者，我很想知道乌克兰最终会如何结局，但显然这是在G20峰会之前，伯纳姆周日飞往美国，他接受了电视台的采访",
  },
  {
    atMs: 36759,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine is is going to conclude but obviously this is ahead of the G20 burnham's flying out to america on on on sunday and he he done an interview with the telegraph",
    translation:
      "你知道，让他的敌人在一场对峙后一天又一天地被方便地死去，我当然不清楚，我不是算命记者，我很想知道乌克兰将如何结局，但显然这是在G20峰会之前，伯纳姆周日飞往美国，他接受了《电讯报》的采访",
  },
  {
    atMs: 37199,
    kind: "final",
    text: "You know, to, to sort of have have his enemies conveniently, conveniently die days after days after a confrontation. And I, I, I don't obviously I'm I'm not fortune teller correspondent. I'd love to see I'd love to be able to say how, how Ukraine is is going to conclude. But obviously this is ahead of the G20. Burnham's flying out to America on on on Sunday and he he's done an interview with the Telegraph today.",
    translation:
      "你知道，就是让他的敌人在一场对峙后，方便地、方便地在一天又一天地死去。而我，我，我，我显然不是算命记者。我很想看看，我很想说乌克兰将如何走向。但显然，这已经在G20之前了。伯纳姆周日要飞去美国，他今天接受了《电讯报》的采访。",
  },
]
