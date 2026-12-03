---
name: timeliste
description: Fill out the Unit4 timesheet from NDLA activity and save it as a draft.
disable-model-invocation: true
---

# Timeliste i Unit4

Estimate what the user worked on each day, agree on a table with them, then type it into
Unit4 through Claude in Chrome and save it as a draft. The user always sends it for approval
themselves, so never click «Sende til godkjenning», not even when asked: tell them to click it.

## 1. Find the periods to fill

Load the Claude in Chrome tools (read the chrome-browser skill first), open
https://ubw.unit4cloud.com/se_kno_prod_web/ in a new tab and wait a few seconds for it to load. If
a login page shows up, ask the user to log in and wait for them.

- The home page «Timelister» lists «Utestående perioder» (overdue, e.g.
  «202649 - Forfaller 12/1/2026 - 12/6/2026») and «Din nåværende periode» (this week). Periods
  are numbered YYYYWW but split at month boundaries, so one week can be two periods.
- Fill the outstanding periods. Include the current period only if the user asks: its days
  aren't over yet.
- Open each period. Status «Ferdig» means it is already submitted: leave it alone. If an open
  period already has rows, tell the user what's there and ask before adding to it.
- The «Arbeidsplan» row shows the expected hours per day (7.50 on workdays, 0.00 on weekends and
  public holidays).
- Step back with ◀ («Forrige periode») to the latest «Ferdig» period and note which
  arbeidsoppgaver and what description style the user used. Follow their conventions.

## 2. Ask for the hours

Ask once how many hours they worked, listing the days you'll fill. Use AskUserQuestion with an
option like «7,5 t alle dager (Recommended)», so they can type exceptions in «Other»
(«fre 4, ons fri»).

- Any workday they don't mention is 7.5 hours.
- Weekends and holidays (Arbeidsplan 0) are 0 unless they give hours.
- A day off or sick day gets 0 work hours. Remind them to register the absence themselves with
  «Legg til fravær»; this skill only enters work.

## 3. Collect the activity

```bash
~/.claude/skills/timeliste/activity.sh FROM TO   # YYYY-MM-DD, both inclusive
```

It prints, per day in local time:

- **GitHub**: each PR or issue the user touched, marked [egen] or [andres], with their commits
  (authored time, which is when the work happened, unlike the commit date that jj rewrites),
  opened/merged, reviews and comments. Reviews on [andres] PRs are code review.
- **jj**: first–last operation per day in the local ndla and deploy repos, a rough working-hours
  span, and local changes not in trunk (work not pushed yet).
- **Claude Code prompts** per workspace: shows what was worked on and for how long, including
  investigations that left no commit (prod troubleshooting, research, reviews).

Leave out the user's personal repos and anything that isn't NDLA work. If a day has little or no
activity, say so in the table instead of quietly inventing work.

## 4. Build the table

Show rows of tasks, columns of days, cells of hours, with a «Sum» column and a «Sum» row. The
user's preferences:

- Short Norwegian task names, without PR or issue numbers, and not too wordy: «Terragrunt for
  infrastruktur», «Kviss som oEmbed», «Feilsøking og feilretting i prod», «Code review».
- Hours only in 0.5 steps, and every day adds up exactly to that day's hours from step 2.
- Merge related work into one row that runs across days: about 5–8 rows per week (10–15 for
  two weeks). Small things go into a related row, or into «Utredninger» (research with no
  deliverable) or «Code review» (reviews, merges and small review fixes).
- Estimate each task from its activity spans, then round and scale so the day fits. Put padding
  on the day's main tasks rather than inventing new ones.
- Give each row an arbeidsoppgave under «NDLA - Utvikling og forvaltning», unless the previous
  period shows the user doing it differently:
  - **NDLA Admin**: infrastructure, CI/CD, deploy tooling, operations and prod troubleshooting,
    code review, research.
  - **NDLA Backend**: Scala backend and APIs, graphql-api.
  - **NDLA Frontend/UX**: ndla-frontend, editorial-frontend, UI and design.

Show the table with an «Arbeidsoppgave» column and flag thin days. Then ask with AskUserQuestion
(«Fyll inn» / «Endre først») before entering anything, and adjust until they're happy.

## 5. Enter it in Unit4

- «Legg til arb.opp...» (bottom left) opens «Velg arbeidsoppgave» after 1–2 seconds; wait for
  it before clicking. Pick the entry under «Favoritter og siste arbeidsoppgaver» (for example
  «NDLA - Utvikling og forvaltning / NDLA Admin»), or search for it in «Søk i prosjekt eller
  arbeidsordre». Then click «Legg til i timeliste».
- The new row appears at the bottom, highlighted, with inputs for «Beskrivelse», «Tidskode» (N,
  keep it), «Enhet» (Timer, keep it) and one per day. Click «Beskrivelse» and type. Triple-click
  each day's input and type the hours with a dot («1.5»). Press Tab after the last value so it
  commits.
- Take a screenshot after adding each row to find where it landed, instead of assuming
  positions (rows are about 33 px apart). Doing one row per browser_batch works well.
- A period longer than 7 days shows 7 day columns at a time; the ◀ ▶ arrows above the day
  columns show the rest.
- Check that «Total angitt» per day matches the table.
- Click «Lagre som utkast» (not the blue «Sende til godkjenning» beside it). A «Vellykket»
  dialog says the timesheet was saved as a draft; click OK. If no dialog appeared, the click
  missed: take a screenshot and click again.

## 6. Report

Say which periods you filled and which you skipped (and why), show what was entered
(arbeidsoppgave, beskrivelse, hours per day), and say that it is saved as a draft and not sent.
Name the arbeidsoppgave choices you made yourself and any thin days. Leave the tab open so the
user can review it and send it themselves.
