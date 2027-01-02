---
"@read-frog/extension": patch
---

feat(subtitles): cut captions at the end of sentences. AI smart segmentation is now Off, Short or Whole: Short breaks a long sentence where a speaker can pause, Whole keeps it on one line where it can. With either, and an AI translating the subtitles, those that come without punctuation are cut into sentences too. It starts on Short for new installs; where it was on it becomes Short, and where it was off it stays off
