# Goal composer

The goal panel sits above the message box. The primary action appears immediately to the left of Cancel.

```text
◎ Goal                                          ▴
Objective
┌───────────────────────────────────────────────┐
│ Ship the update                               │
└───────────────────────────────────────────────┘
                             [▶ Start] [Cancel]

◎ Goal   Saved                                  ▴
Ship the update
[Edit]                       [▶ Start] [Cancel]

◎ Goal   Active                                 ▴
Ship the update
                             [Ⅱ Pause] [Cancel]

◎ Goal   Paused                                 ▴
Ship the update
[Edit]                      [▶ Resume] [Cancel]

◎ Goal   Blocked                                ▴
Ship the update
Waiting for repository access.
[Edit]                      [▶ Resume] [Cancel]

◎ Goal   Completed                              ▴
Ship the update
[Edit]                        [✓ Done] [Cancel]
```

Start, Pause and Resume collapse the panel after success.

```text
◎ Goal   Active    Ship the update              ▾
```

- **Cancel** discards a new draft or clears the current goal, stops its active run and hides the panel.
- **Done** clears the completed goal and hides the panel. The transcript and event history remain.
- **Escape** in the editor discards edits and keeps any existing goal. The chevron collapses an existing goal or dismisses a new draft.
- **Edit** opens the objective editor. Pause an active goal before editing it.
- **Start** submits the objective and launches it. If launching fails after submission, the saved objective remains available to retry.
- Offline, changes stay in the open editor until it closes. Actions requiring the server are disabled.
