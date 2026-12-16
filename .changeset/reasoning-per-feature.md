---
"@read-frog/extension": minor
---

feat(built-in-ai): set how much Built-in AI reasons for each feature. On the API Providers page, each feature and AI action a Built-in AI model runs has its own reasoning level at the end of its row in that model's card, and each model keeps its own levels: a feature switched back to a model finds the level it had there. Chat starts at Low, so it plans its tool calls; every other feature and AI action starts at the model's lowest level. A level you set for a whole model before moves to each feature and built-in AI action on that model; your own AI actions start from their default. The levels sync with cloud sync.
