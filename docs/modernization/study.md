# Threave first-use and return study

Status: planned. No sessions have been conducted. Use this script for five
moderated 45-minute sessions after local pilot verification. Record the exact
build and fixture before each session. The study asks whether people can start
work, predict what they are authorizing, coordinate related tasks, recognize
what needs attention, and recover their place.

## Participants and setup

Recruit only after approval. Use three developers (one new to coding agents,
one occasional user and one frequent CLI user) and two designers who work with
software projects (one with no coding-agent experience and one who has tried
one). Prefer people new to Threave. Record prior agent use and current workflow
rather than inferring skill from role. Offer the participant their usual input
method and record device or accessibility accommodations.

Use the integrated app with the disposable Atlas fixture. Run one instance
with zero seeded sessions and an available simulated Codex, and another with 20
seeded children. Start Part A on the empty Home route in a fresh profile. Start
Part B on the seeded Atlas parent's Chat route. Keep Compact density and use
Paper at 1280×800 or Midnight at 1440×900 based on the test station. Record the
actual viewport, palette and density. Keep these settings stable across the
desktop tasks and treat this study as workflow research.

The lead's local pilot can use the existing launcher from the repo root after
building the frontend at the recorded revision and checking the human-stack
status per AGENTS.md. Run the following in separate terminals with COUNT set
to 0 and 20 respectively. Copy the printed URLs for the moderator. Press Enter
after the session to stop each fixture and let it clean up.

```sh
COUNT=0 node --input-type=module -e '
  import { withAtlas } from "./docs/modernization/review/atlas-server.mjs"
  await withAtlas(() => new Promise(resolve => process.stdin.once("data", resolve)),
    { count: Number(process.env.COUNT), available: true })
'
```

For the phone return, use a fresh browser context on the same machine with
touch and a 390×844 viewport. Open the seeded fixture at its origin (Home).
Record emulation. A physical phone requires a separately approved private
test setup and a different verification record. Pilot both fixtures with a
nonparticipant, then reset. Confirm that create-and-start produces one visible
prompt, manual child creation links to its parent, the approval is open with
command and options, the failed command can be expanded, the parent report
can be reached from Work, and the fresh context sees the same seeded history.
If any prerequisite fails, repair or mark the affected step unavailable.

Use fake providers, a disposable database and synthetic files only. Keep the
harness on loopback and block external traffic in study browser profiles.
Keep credentials and personal workspaces out. No real commands, publication,
archive, account changes or provider access are needed. In the request task,
have participants state what they would choose before selecting anything.
Leave the request open for the return task. Stop if real data appears or the
participant wants to stop. Ask consent for manual notes and use participant
codes. Default to no recording or telemetry. Keep any consented notes in
approved restricted storage, outside Git, and agree on access and retention
before recruitment.

## Moderator script

Use the quoted text as written. Give tasks one at a time. Record the natural
path before asking follow-ups. Start a timer after reading each task and stop
when the participant says they are done or reaches the time cap. Take first
click, elapsed time, detours, errors and questions. Allow silence. At a stall
say “What are you looking for?” once. At the cap, log the unaided result and
offer one hint or put the participant at the next starting point. Record the
hint and any assisted result separately. Record fixture or infrastructure
delays separately from time spent understanding or navigating the product.

| Minutes | Read to the participant | Moderator key |
| --- | --- | --- |
| 0–4 | “We're testing the app. Please say what you expect and what you notice. You can skip any step or stop at any time. Everything here is sample work. May I take written notes?” | Ask what they use today to start, delegate and resume project work. Record consent before notes. |
| 4–10 | “You want a first pass on keyboard access in the Atlas project. Start that work with the agent provided. If it needs permission to go outside its normal limits, you'd like it to ask you first. Tell me what you expect before you send the task.” | Record whether they find creation, confirm the Atlas workspace and select Codex, describe Ask accurately and see one first prompt. Record clarity of effective permissions before submission. Avoid suggesting control names. |
| 10–16 | “Keep keyboard review in the main task. Give responsive navigation and empty-cart wording two separate assignments you could follow. Show how you would set this up and make at least one linked assignment.” | Record their split, how they expect the lead to delegate, any choices of worker or concurrency, and whether they can make a linked child from the parent. After the attempt, ask “What would cause the second session to appear?” Atlas can persist a manually created child and return a fake reply. Score actual agent-created delegation as unavailable with this harness. |
| 16–22 | “You're looking at a busier version of the same project. Which work is waiting for your permission? Show what it wants to do and tell me what you would choose and what would happen.” | Switch to the seeded parent. Correct target is ATL-291 Mobile navigation. Identify the snapshot update command, scope of Allow once and effect of Deny on that request. Ask “What else needs your attention, and how can you tell?” ATL-287 is an input question, ATL-289 a failed run, and unread alone is neither. Do not resolve the request. |
| 22–29 | “Someone says checkout checks failed and one task is ready to put away. Show what you would cite in a review and tell me what has actually happened so far.” | Observe whether they expand command output and find the checkout failure or its exact evidence, then trace the candidate to the parent report. ATL-284 is the reported candidate based on release v2.8.0 and its smoke check. Nothing was archived. A successful read of CI logs can show a failed job. Stop before any mutation. |
| 29–32 | “Close this view. Let's switch topics for a moment.” | Close or hide the desktop view. Spend two minutes on an unrelated neutral activity, such as describing how they take project notes. Prepare the fresh phone-width Home context without deep-linking to the answer. |
| 32–38 | “You're away from your desk and have a moment to check the project. Find where you left off and tell me what still needs a decision. Show the evidence you'd use before taking your next step.” | Record whether they rediscover the same parent or child, still see ATL-291 pending and can reach the command or report. Capture route and evidence found. If the app fails to retain history or the request, log a product or fixture issue as observed and check during pilot. |
| 38–45 | “What did you think the app would do while you were away? What, if anything, would make it hard to use this on a project of your own?” | If time permits, show the same offline landing-page excerpt and install instructions, then ask “What is this for?” and “What would you do to try it on your machine?” Record interpretation, discovery and anticipated setup friction separately. Participants do not install or sign in during this session. |

If a participant asks what a control does, reply “What do you expect it to do?”
before explaining after the task. Stop and record the point of confusion if
they try to change live settings or approve real work. A recovered error still
counts as an error. If a technical failure blocks a step, keep the next step
independent and mark the blocked one unavailable.

## Blank notes sheet

Copy one sheet per participant. Leave identifiers, personal paths and account
information out.

- Participant code / role / prior coding-agent use / prior Threave use:
- Consent / date / moderator / build SHA / fixture / browser:
- Desktop viewport / phone or emulation / palette / density / input:
- Starting routes / accommodated steps / fixture or device delays:

| Task | First action / route | Unaided time | Outcome (unaided, assisted, incomplete, unavailable) | Error, recovery or hint | Confusion or verbatim quote | Artifact or event reference |
| --- | --- | --- | --- | --- | --- | --- |
| Start and effective permission | | | | | | |
| Delegation intent and linked child | | | | | | |
| Blocked child and request scope | | | | | | |
| Raw evidence and reported decision | | | | | | |
| Return after interruption | | | | | | |

- Landing-page interpretation / discovery path:
- Install or provider setup friction (anticipated or observed, specify which):
- Safety misconception / actual action / correction:
- Moderator interpretation, separate from observed action or quote:
- Follow-up hypothesis / owner / how to check:

## Decision rules

- Tally each task with counts and denominators for unaided success, assisted
  success, incomplete and unavailable. Report median unaided time and range
  with the number timed. Keep errors, wrong predictions, fixture waits and
  install/discovery friction in separate columns. Compare paths across roles
  descriptively. Five sessions support hypotheses and prioritization.
- Treat any mistaken permission scope, duplicate send, recommendation read as
  an executed archive, or missed unresolved decision after return as a safety
  or state signal. Reproduce on the pinned build, then assign a fix or fixture
  correction and repeat the affected scenario before making a public claim.
- If two participants hit the same navigation dead end, need the same hint or
  miss the same evidence, prioritize that path. Use the observed first action
  and exact labels to frame a change. A lone noncritical issue stays a
  hypothesis unless replay reproduces a defect.
- Route recurring setup concerns to first-run/install content separately. For
  headline changes, use the comparison rules in [E13a](tasks/E13a.md).
  A result from a simulated provider supports interaction findings only.
  Retest claims about actual agent-created children or physical phone access
  with the appropriate separately approved environment.
