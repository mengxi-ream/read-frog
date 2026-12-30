---
name: extension-ab-testing
description: Run an A/B test in the Read Frog extension, from the design to deleting the losing version. Covers who takes part, drawing the arm on the device, the exposure event, metrics, the PostHog experiment and its server-only flag, the remote stop through our API, and reading the result. Use whenever someone wants to A/B test or experiment with a change in the extension, compare two versions with real users, or find out whether a change helps retention or adoption; to launch, check, read, stop or clean up an experiment; and before creating any PostHog feature flag for the extension, because the wrong kind is billed for every request.
metadata:
  author: read-frog
  version: "1.0.0"
---

# Extension A/B Testing

An experiment has three parts, and each answers one question:

| Question | Who answers | Where |
|----------|-------------|-------|
| Which arm does this install get? | The extension, on the device | `src/utils/experiments/<name>.ts` |
| Is the experiment running? | Our API, from the experiment's PostHog flag | `src/entrypoints/background/extension-experiments.ts` asks, and `src/utils/experiments/extension-experiments.ts` keeps the answer |
| Did the change work? | PostHog, from the events the extension sends | `src/entrypoints/background/analytics.ts` |

One name ties them together. It is the flag's key in PostHog, the key our API answers for, and the `<name>` in `$feature/<name>` on the exposure event.

`popup-mode-switch` is the example to copy: the two files of that name, in `src/utils/experiments` and `src/entrypoints/background`, and what uses them. A finished experiment is deleted, so if it is gone, find it in the history: `git log --oneline -- src/utils/experiments`. Don't copy `quota-wall-a`: our API doesn't know it, so only a release can stop it.

Below, *the place* is the part of the extension that the experiment changes. For `popup-mode-switch` it is the popup.

PostHog's own experiment guides let the SDK evaluate the flag. That part does not apply here.

- Launching, stopping and ending an experiment are the owner's decisions. Ask first.
- This repository is public, so the pull request doesn't describe the test: not in its title, description, commits, changeset or demo, whatever `create-pr` asks for. Ask the owner what to write instead.

## Why the extension never asks PostHog for a flag

PostHog bills each request that evaluates a flag, and an MV3 service worker starts again all day long. Versions 1.42.0 to 1.45.1 asked on every start, and people still run them. They are quiet while the project has no flag on, and ask again as soon as it has one. Those requests are free only as long as there is nothing in them to evaluate. So:

- Keep `advanced_disable_flags: true` in the PostHog client.
- Make every flag in the extension's PostHog project server-only (`evaluation_runtime: server`) before it is first turned on. If a browser can evaluate a flag, each of those requests is billed.
- Don't rely on evaluation contexts. The old versions name none, and get the flag anyway.

That project's ID and public token are at the top of `packages/api/src/services/internal/extension-experiment/extension-experiment-service.ts` in read-frog-monorepo.

## 1. Settle the design first

Agree on these with whoever asked for the test, before writing code:

- **Who takes part.** To learn whether people notice or understand something, take new installs only: people who already know their way around hide the difference. Otherwise take everyone who reaches the place.
- **The arms.** `control` is what ships today, and `test` changes one thing.
- **Where exposure happens.** The moment someone can see what differs, by the same rule in both arms, whether or not they use it. Counting installs that never got there drowns the difference. Counting only people who used it compares different kinds of people.
- **One primary metric** that says whether the change did its job, and **one guardrail** that would stop it from shipping, usually whether people come back in the second week. Anything else is for reference; say so in its name.
- **What else is running.** Two experiments may overlap, because their draws are independent. They may not change the same place or move each other's primary metric.
- **How many people it takes.** Exposures a day times days, against the smallest lift worth shipping. If six weeks are not enough, test a bigger change or don't test.
- **The day it is read, and which result ships what.** Read it once. Looking every day and stopping at a good moment finds winners that aren't there.

Before choosing a metric, check what the events can show. Most features send `feature_used` once a day at most, wherever they are used: a translation from the popup hides the same day's translation from the floating button. So it counts days, not uses or places. If the metric needs more than that, it needs its own event.

Keep the hypothesis, the metrics and the results in the experiment's description in PostHog. This repository is public.

## 2. The extension

1. **Draw the arm** in `src/utils/experiments/<name>.ts`.
   - New installs only: draw at random in `onInstalled` when the reason is `install`, and store the arm. Keep an arm that is already there, because Safari reports an install again each time the extension is switched off and on.
   - Everyone: hash the analytics install ID together with the experiment's name. The arm needn't be stored, and the name keeps the arms of two experiments from lining up.
   - Put the end of enrolment in the code, as a date. The flag can't do this job: turning it off also takes the arm from people who are still being measured.
   - Leave out installs whose events never come. Firefox has analytics off until someone turns it on (`DEFAULT_ANALYTICS_ENABLED`).
2. **Show the arm** only when there is one and `isExtensionExperimentRunning(name)` says yes. In every other case, both arms show what ships today. Read both before the first render, so that one version is never swapped for the other on screen.
3. **Ask our API** with `refreshExtensionExperiments()` as the arm is drawn, and again each time someone reaches the place.
   - It asks once an hour at most, or once a minute while no answer comes, so call it as often as people get there. Never call it when the service worker starts, which happens all day long in every install.
   - Don't make the page wait for it. Someone who gets there before the first answer sees today's version, isn't counted, and takes part the next time.
4. **Send the exposure** from the background, once per install: `experiment_exposed` with `experiment`, `variant` and `$feature/<name>`. The page reports what it showed, because it can close before a request leaves it. Someone who got today's version because no answer had come yet has seen neither arm, and must not count. Mark the install as exposed only when `captureExperimentExposedInBackground` returns true. It returns false while analytics is off, and someone who turns it on later still counts from then.
5. **Send what the metrics need.** Declare new events in `src/types/analytics.ts`, check them in the background before they go out, and throttle what a person can repeat. Nothing in them may say who someone is or what they read.

Test the draw (each arm half the time, once, never after the end date), the exposure (once with two pages open together, tried again when it wasn't captured, never for an arm that wasn't shown) and what is shown when the API says no or nothing.

## 3. Our API

`extensionExperiment.status` answers for the names in `EXTENSION_EXPERIMENT_KEYS`, in `packages/api/src/domain/experiment/extension.ts` of read-frog-monorepo. Add the name there, and to `extension-experiment-service.test.ts`, which checks the whole answer. Merge and deploy it before the extension is released. Until then the name is missing from the answer, and nobody takes part.

Don't remove a name while versions that ask for it are still in use. A missing name means "not known", so installs keep their last answer, and the experiment stays on for good where that was yes. Turn the flag off instead.

## 4. PostHog

The order matters, because a new flag is open to browsers:

1. Create the experiment as a draft in the extension's project, with the name as the flag's key.
   - Give `control` and `test` the same split as the draw, because PostHog checks the exposures against it.
   - Set the rollout to 100%. Our API asks as one fixed person, so a smaller rollout only turns the whole experiment on or off. To take fewer people, limit the draw.
   - Set the exposure to the custom event `experiment_exposed` where `experiment` is the name, not to PostHog's default.
2. Set the flag's evaluation runtime to `server` while it is still off.
3. Add the metrics. PostHog rejects events it has never received unless you tell it to accept them. Count only people whose window is over, or the newest ones pull every rate down.
4. Launch it before the extension is released, because earlier exposures don't count. Leave it running. There is no need to pause it to save money, and pausing is how it is stopped.
5. Ask for flags as a browser does. `flags` must come back empty:

   ```bash
   curl -s 'https://us.i.posthog.com/flags/?v=2' -H 'content-type: application/json' \
     -A 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' \
     -d '{"token":"<the project token>","distinct_id":"flag-check"}'
   ```

   Keep the user agent. PostHog takes plain `curl` for a server and gives it the server-only flags. Our API makes the same check each time it asks PostHog, and logs an error when a flag comes back.
6. Look at the project's billed flag requests over the next days. A few hundred a day are our API's own, which asks PostHog at most every five minutes in each process. Thousands a day, day after day, mean that a browser can evaluate something: turn that flag off.

## 5. Check it in a real browser

Start from `references/harness-template.mjs`; its header says how to build the extension and run it. It stands in for our API and PostHog, installs the extension in Chrome for Testing, opens the real popup, and prints what each step showed, asked and sent. For a place on web pages, `.agents/skills/extension-puppeteer-debugging/SKILL.md` says how to drive them.

- [ ] A new install has one arm and has asked once before anything is opened.
- [ ] Each arm sends one `experiment_exposed` the first time it is shown, and none after that.
- [ ] Updating from the released version draws no arm and sends nothing, when only new installs take part.
- [ ] Until the API has said yes, people get today's version and no exposure goes out. Try a no, an API that can't be reached, and an answer without the name.
- [ ] After a yes, the last two change nothing.
- [ ] After a stop, today's version is back the next time, once the new answer has come.
- [ ] Nothing goes to `/flags`, even when the server says that the project has flags. The ask carries no cookie and no install ID.

What has cost hours:

- posthog-js sends nothing from a `HeadlessChrome` user agent, and says so only once, in the console. Launch with a normal `--user-agent`.
- The daily limit exists only in builds with `WXT_ANALYTICS_DAILY_FEATURE_CACHE_ENABLED=true`, as release builds have.
- For a real `update` event, swap the files in place and call `browser.installExtension()` on the same directory again. Restarting the browser on the new files doesn't send one.

## 6. While it runs

- In the first days after the release, check that exposures arrive and that the arms are as large as the split says. PostHog flags a mismatch below p = 0.001. That means a bug in the draw or the exposure, and the results mean nothing until it is fixed.
- A metric with a 14-day window stays empty for the first two weeks.
- Leave the primary metric alone until its day.

## 7. Read it, once

- Recalculate the metrics first. PostHog can show an old result.
- Be careful when a few installs send most of the events: PostHog's interval for a relative change can then call noise significant. Compare the share of installs that did it at all, or bootstrap over installs.
- Do what was agreed for that result. If nothing clearly changed, keep what ships today.

## 8. Stop it and clean up

To stop it for users, **pause the experiment in PostHog**, which turns its flag off. Our API knows within five minutes. An install asks again when someone reaches the place more than an hour after its last answer, and shows today's version from the time after that.

*End* and *Ship variant* don't stop it. *End* leaves the flag on, and *Ship variant* changes an answer that the extension never reads. Pause it first, then end it with its conclusion.

Treat a stop as final. After a while with today's version, people are no longer new to it, so a test that needs new people has to start again under a new name.

Then, in one PR, ship the winner and delete the draw, the exposure, the other version, and their tests and events. Keep what every experiment shares: both files named `extension-experiments.ts`, `src/utils/orpc/anonymous-background-client.ts`, and `captureExperimentExposedInBackground` with the types of `experiment_exposed`.
