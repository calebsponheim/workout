# Coaching rules for next-workout advice

How an agent turns `node workout-app/tools/brief.mjs --sync` into advice. The brief computes the flags; these rules decide what to do about them. `plan-review.md` wins over `training-plan.md` wherever they disagree.

## Priority order

1. **Safety (RED).** Lightheadedness or knee pain overrides everything below. Do not prescribe through it, do not explain it away with fueling, caffeine or a Garmin score, and do not diagnose. Lightheadedness → no heavy compounds that provoke it until evaluated; stop the set if it recurs; fainting, chest pain, palpitations or unusual breathlessness → urgent care. Knee pain → skip or regress loaded knee-dominant work that day.
2. **Protect the key runs.** Thursday quality and the Saturday long run matter more than lifting volume. If a lift would compromise them, cut the lift.
3. **Recovery (AMBER).** Two or more recovery markers off (the brief's "Recovery strain"), or repeated "weak" Garmin feel → yellow-light day: lower-body lifts 3 → 2 sets, hold loads (no increase), squat → leg press if warm-ups feel wrong. Upper body proceeds as planned unless the athlete reports general fatigue.
4. **Progression (default).** Otherwise trust the app target. The app adds reps, then +5 lb, only when every set hit the top of the range at the planned load with the planned RIR logged. Never add load *and* sets *and* mileage in the same week.

## Specific rules

| Signal | Action |
|---|---|
| Easy runs > ~35% of time in Z3+ | Tell the athlete to run easy days slower (conversation pace / Z2). Don't change lifting for this alone. |
| Mileage up > 15% week over week | No added leg volume or load increases on legs this week. |
| One marker off (single short night, one low HRV) | Proceed as planned. Mention it only if warm-ups feel heavy. |
| RIR missing on recent lifts | Remind to tap last-set RIR; progression is held until it's logged. |
| No lift history for an exercise | Starting weight = something that leaves ~3 RIR on the first working set (weeks 1–2) or the planned RIR after that. Ramp sets in the app find it. |
| Knee niggle (not pain) | Controlled range, planned RIR or easier, no load increase on knee-dominant lifts. |
| Taper (weeks 14–15) | Fewer sets, ≥3 RIR, never increase load. |
| Data gap (no Garmin sync, no app data) | Say what's missing and give plan-default advice; don't infer. |

## What the agent may change

- Today's weight/rep targets (the athlete edits them via **Edit** in the app), sets per lift, swaps to the built-in alternate, skipping an optional or knee-dominant lift.
- Not: the program structure, the calendar, or medical guidance beyond the safety rule above. Suggest those as questions for the athlete.

## Output format

Keep it glanceable; the athlete reads it on a phone before the gym.

```
<Session> · <date> · week N
Go / Yellow-light / Stop-and-check   ← one line, the decision
- Lift changes: only the lifts that differ from the app target, with the number to enter
- Runs: one line if relevant (e.g., slow the easy days)
- Why: 1–2 lines citing the brief's numbers
- Data gaps: only if they changed the advice
```
