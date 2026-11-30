# How to make a Kala tutorial video

## What you'll make

A 1 to 1.5 minute video that shows one Kala flow on real Kala screens, in the same format as "Track your time": a RAVN title card, close-ups that follow each click, one caption per action, numbered steps, a closing card and music. You write a short script of steps; the computer does the clicking, the screenshots and the video.

Making a video has six steps, and only the first two need you:

1. Plan the flow (pick it, list the clicks, write the captions)
2. Write the script file
3. Record and check (automatic)
4. Preview and render (automatic)
5. Review the video
6. Share it and clean up

None of this uses Claude. Claude can help write the script if you want (last section).

## Before you start

You need four things, all free.

| What | Why | Where to get it |
| --- | --- | --- |
| A Windows PC with PowerShell | Everything runs on your computer | Already there |
| This `kala-tutorials` folder | The scripts, video design, fonts and music | Ask Belén for access to [the repository](https://github.com/belencamargo-ravn/kala-tutorials), then run `git clone https://github.com/belencamargo-ravn/kala-tutorials.git`. The `node_modules`, `auth` and `out` folders aren't in it: they are built on your PC |
| A Kala Dev account | The recorder signs in to Kala like a person does | [Kala Dev](https://kala-development.up.railway.app/). Best: a demo account for the role the video shows (Member, Team Manager, Admin), so its menu matches and test data stays out of real time sheets |
| The Kala wiki | A starting list of flows (any flow in Kala works, documented or not) | [Product Guide › How it works](https://github.com/ravnhq/kala/wiki) |

Recording does everything for real: it creates entries, submits them, and so on. Use a demo account, or plan to clean up afterwards (step 6).

## One-time setup (about 15 minutes)

Do this once per computer. Open PowerShell for each step.

1. Install Node.js, then close and reopen PowerShell:

   ```
   winget install OpenJS.NodeJS.LTS
   ```
2. Go into the folder and install what it needs (this also downloads ffmpeg, the tool that builds the video):

   ```
   cd C:\path\to\kala-tutorials
   npm install
   npm run setup
   ```
3. Sign in to Kala once. A browser window opens; sign in with your Kala Dev (or demo) account. The window closes by itself when you reach the Tracker.

   ```
   npm run login
   ```
4. Test with the existing video, to make sure everything works:

   ```
   npm run tutorial specs/track-time.yml
   ```

   You should end up with `out\track-time\track-time.mp4`. If you get an error, see Troubleshooting below.

The sign-in is saved in the `auth` folder and lasts a while. When it expires, the recorder says so: run `npm run login` again.

### Recording as another role (impersonation)

A Member, Team Manager or Project Manager sees a slightly different Kala than an Admin. To record their view without their password, save an impersonated sign-in once per role (you need to be an Admin):

```
npm run login -- --as member
```

A browser window opens on **Settings › Members**. Click **Impersonate** on the person to record as; the window closes by itself once Kala's red "Acting as" bar appears. Then add `account: member` to the top of a script, and it records as that person. The red bar is hidden in the screenshots, and the page moves back up into its place.

Use any short name: `--as manager` saves `auth/manager.json` for `account: manager`. Pick a demo person whose data can appear in a video. If the impersonation ends (you clicked Stop, or the sign-in expired), the recorder says so: run the same login command again.

## Step 1: Plan the flow

A good video shows one flow, from one role, in 10 to 20 clicks. Plan it on paper first; it is most of the work.

1. **Pick the flow.** Any Kala flow you can click through works: a feature people ask about, something new, a screen the wiki doesn't cover yet. The wiki's role pages (Member, Team Manager, Project Manager, Admin) are a handy starting list.
2. **Do it by hand in Kala Dev.** Write down every click and everything you type, in order, and the screen where you start (for example `/time-off`).
3. **Group the clicks into 2 to 4 sections.** Each section becomes a numbered step on the title card and a "STEP 02" divider. Keep section names short ("Start the timer", "Submit for approval").
4. **Write one caption per click.** Under 60 characters, saying what to do or what just happened: "Pick the **Project** it belongs to." Wrap the exact on-screen words in `**double asterisks**` so they show in gold.
5. **Decide the demo data.** What you will type, which project or dates you will pick. Use realistic but made-up text, never real client details.
6. **Check the starting state.** The recorder starts from the screen as it is. If the flow needs an empty week or no pending requests, clean up first.

Two things don't work yet: pages where you have to scroll to reach a button (the video jumps instead of gliding), and anything that only appears on mouse hover, like tooltips.

## Step 2: Write the script file

Each video has one script file in `specs`. Start from the existing one:

```
copy specs\track-time.yml specs\request-time-off.yml
```

Open it in any text editor (Notepad or VS Code). The top describes the video; then comes one block per step.

| Top field | What it is | Example |
| --- | --- | --- |
| `title` | Big title on the first card | `Request time off.` |
| `eyebrow` | Small gold line above the title | `Kala · Time off` |
| `path` | Where it lives in Kala; shown on the title, bottom bar and closing card | `[Kala, Track, Time Off]` |
| `tagline` | Big line on the closing card | `Pick. Request. Done.` |
| `start` | The Kala page to open first | `/time-off` |
| `sections` | Your 2 to 4 sections; `short` is the bottom-bar label | `- { name: Make the request, short: Request }` |
| `footer` | Optional: a different line for the closing card | `Questions? Ask in #kala-pilot` |
| `account` | Optional: record as an impersonated person (see "Recording as another role") | `member` |
| `setup` | Optional: prepare data before step 1 through Kala's API (or alone with `npm run prep <spec>`). `clearUnsubmitted: true` deletes all of the person's unsubmitted entries, for a clean slate. `fillWeek` fills a week on a project so it adds up to `totalHours` (`weeksAgo: 0` = this week's earlier days, leaving `reserveToday` hours for what the video adds today; `replace: true` first deletes unsubmitted entries in that week). `removeFutureEntries: true` deletes only unsubmitted entries dated after now. For refunds: `removeReimbursements: { description: ... }` removes the person's earlier refund requests with that description (Kala never deletes approved ones: add `keepApproved: true` to skip them). `removeTimeOffPolicy: Parental Leave (demo)` does the same for a time-off policy. `removeProject:` and `removeClient:` do the same for a project and a client (project first; Kala won't delete a project with time entries or a client with projects). For groups: `removeGroup: Mobile squad` deletes a group with that name left over from an earlier run (names must be unique). For time off: `cancelTimeOffRequests: true` cancels the person's pending requests, and `timeOffBalance: { policy: Vacation, atLeastHours: 40 }` assigns them to the policy if needed and tops the balance up. With `account:`, it writes with your own Admin sign-in, because Members can't change entries older than a couple of days. See `scripts/setup.mjs` | see `specs/track-time.yml` |

Each step says **what to do**, **on what**, and **the caption**:

```yaml
- section: Stop or add manually     # only on the first step of a section
  do: click                         # click | type | key | wait | show | reload | goto | upload | approveTimeOff | approveReimbursement
  target: { label: Stop timer }     # what to act on
  caption: Done? Click **Stop**.
```

| Step field | Use it for |
| --- | --- |
| `do: type` + `text` | Typing. Add `clear: true` to empty the field first, `press: Escape` or `press: Tab` to press a key after. For a secret such as an API key, write `text: { env: CLOCKIFY_API_KEY }` and set it first in PowerShell (`$env:CLOCKIFY_API_KEY="..."`), so it never sits in the script |
| `do: wait` + `seconds` | Letting time pass (a running timer) |
| `do: show` | No action: point at something while the caption explains it |
| `waitFor` | Wait until something appears before the screenshot (`{ label: Stop timer }`) |
| `focus` | After the click, frame what opened (`{ role: dialog }`) |
| `highlight` | Frame something in gold (`{ label: Billable }`). Give a list of targets to frame several things in one box |
| `wide: true` / `zoom: 1.3` | Override the camera: whole screen, or a looser or tighter close-up |
| `hidden: true` | Do it, but don't show it as its own step (a page reload) |
| `do: approveTimeOff` | Approves the person's pending time-off request with your own Admin sign-in, then reloads (use with `hidden: true`), to show the approved state |
| `do: upload` + `file` | Attaches a file to the form without the system file picker (`file:` path from this folder, e.g. `template/assets/sample-receipt.png`; `input:` the css of the file field, default the dialog's). In the video it looks like a click on `target` |
| `do: approveReimbursement` | Approves the person's pending refund requests with your own Admin sign-in, then reloads (use with `hidden: true`) |
| `acceptConfirm: true` | Click **OK** on the browser's own confirm pop-up this step opens (Kala uses one to delete a task or remove a project member). Without it, the recorder clicks **Cancel** |
| `hold: 1` | Stay one extra second on this step |
| `duration: 1.2` | Set how long the step lasts, in seconds, for quick clicks (normally it follows the caption length) |

**Finding the target.** Try these in order:

1. `{ label: ... }`: the button's accessible name. In Chrome, right-click the button › Inspect and look for `aria-label="..."`.
2. `{ role: button, name: ... }` or `{ role: link, name: ... }`: the words written on it.
3. `{ placeholder: ... }`: the grey hint text inside an empty field.
4. `{ text: ... }`: any visible words, such as a project in a list.

Add `within: "<css>"` to search inside a popup only (the project picker is `"[data-radix-popper-content-wrapper]"`, a dialog is `"[role=dialog]"`), and `nth: 0` to pick the first of several matches.

A real example from `track-time.yml`, picking a project in the popup:

```yaml
- do: click
  target: { label: Select project }
  focus: { css: "[data-radix-popper-content-wrapper]" }
  caption: Pick the **Project** it belongs to.

- do: click
  target: { text: Patient Portal Redesign, within: "[data-radix-popper-content-wrapper]" }
  highlight: { label: Billable }
  caption: Billable projects turn on **$** by themselves.
```

You don't plan camera moves. The camera follows each target, stays still when the next one is already on screen, fits popups and dialogs, and moves to any gold highlight.

## Step 3: Record and check

```
npm run record specs/request-time-off.yml
npm run check specs/request-time-off.yml
```

The recorder opens Kala in a hidden browser, does each step, and takes a sharp screenshot after each one (2880×1620, Retina quality). It prints each step as it goes. The check then makes sure every screenshot is full size and not blank or half-loaded.

**When a step fails,** the error names the step and the target it couldn't find. Watch it run in a visible browser to see what's on screen at that moment:

```
npm run record specs/request-time-off.yml -- --headed
```

Usually the fix is the target: a different label, `nth: 0`, or `within:` for a popup. Change it, then record again.

## Step 4: Preview and render

First a quick preview, about 20 seconds: 16 frames spread across the video.

```
npm run render specs/request-time-off.yml -- --stills
```

Open `out\request-time-off\stills-sheet.png`. If captions, zooms and highlights look right, render the full video (a few minutes):

```
npm run render specs/request-time-off.yml
```

In `out\request-time-off\` you get:

- `request-time-off.mp4`: the video, 1920×1080 with sound
- `request-time-off.srt`: the captions as a file, for players that support them
- `preview-sheet.png`: 16 frames from the finished video

**Changed only a caption, the title or a camera setting?** Run `npm run render` again. Recording is only needed when the clicks change.

**Shortcut:** once a script works, `npm run tutorial specs/request-time-off.yml` records, checks and renders in one go. List several scripts to make them in a batch.

## Step 5: Review before sharing

Watch the whole video once with sound on, then tick these off:

- [ ] Every caption matches what happens on screen at that moment
- [ ] Gold words are the exact labels on Kala's buttons
- [ ] Every gold frame is on screen, around the right thing
- [ ] Close-ups are sharp and nothing important is cut off at the edges
- [ ] Only demo data is visible: no real client names, rates or personal entries
- [ ] The sound is at a comfortable level and ends with the closing card
- [ ] The closing card points to the right Slack channel

If something is off, fix the script and run `npm run render` again (or `npm run record` first if the clicks changed).

## Step 6: Share and clean up

1. **Share the MP4 file itself** in Slack, not a link to it, so people get full quality. A post you can adapt:

   > Hey team! :raised_hands: Here's a short video on how to \<do the flow\> in Kala. Questions? Ask in #kala-pilot.
2. **Clean up Dev.** Remove what the recording created (entries, requests, submissions), unless you used a demo account that nobody else looks at.
3. **Keep the script.** When Kala's screens change, run `npm run tutorial specs/<name>.yml` again for an up-to-date video, with no extra work.

## Troubleshooting

| You see | What to do |
| --- | --- |
| `ffmpeg not found` | Run `npm install` in the folder, then try again |
| `No saved sign-in` or `your saved sign-in expired` | Run `npm run login` and sign in again |
| A step times out waiting for a target | Run `npm run record ... -- --headed` to watch, then fix that step's `target` (label, `nth: 0`, or `within:`) |
| `Quality check FAILED: looks blank or still loading` | Open that screenshot in `out\<name>\recording\`. If it looks right (an empty list, a mostly white page), it's a false alarm: go on and render. If it's really blank or half-loaded, add `waitFor:` to that step or raise `settleMs` in `kala-tutorials.config.json` (700 = 0.7 s), then record again |
| The camera frames the wrong thing | Add `focus:` or `highlight:` to the step, or `wide: true` / `zoom: 1.3` |
| Close-ups look soft | Set `captureScale` to 3 in `kala-tutorials.config.json`, then record again |
| **Submit for approval** stays greyed out after adding entries | A known Kala bug: keep a `do: reload` step with `hidden: true` before submitting, as in `track-time.yml` |
| `No saved sign-in for "member"` or `no longer impersonating anyone` | Run `npm run login -- --as member` and click **Impersonate** again |
| `You can't submit entries dated in the future` | Add `removeFutureEntries: true` under `setup`, and make sure the times the video types are already past in that person's timezone |
| `Setup: this person can't log time to "..."` | Use a project that appears in that person's Project picker |
| `npm` or `node` is not recognized | Close and reopen PowerShell after installing Node.js |

Still stuck? Send the error and `preview-sheet.png` to Belén.

## Optional: let Claude write the script

Claude can turn a flow into a first draft of the script, which is a short, cheap text task. Attach `specs/track-time.yml` as the example, then paste:

```
Write a kala-tutorials script for this Kala flow, in the same format as the attached track-time.yml.
- One flow, from the <role> role, starting at <page, e.g. /time-off>.
- 2 to 4 sections with short names; one caption per step, under 60 characters, exact on-screen words in **bold**.
- Targets: prefer { label: ... }, then { role: button, name: ... }, then { placeholder: ... } or { text: ... }.
- Use made-up demo data. Add a comment "# check" next to any target you are not sure about.

The flow (from the wiki, or the clicks I wrote down in Kala):
<paste the flow's steps here>
```

Then run step 3. Any target marked `# check` is the first place to look if a step fails.

## Reference

### Settings (`kala-tutorials.config.json`)

| Setting | Default | Notes |
| --- | --- | --- |
| `baseUrl` | Kala Dev | Point it at another Kala environment |
| `viewport` | 1440×810 | The size of the Kala window being recorded |
| `captureScale` | 2 | Screenshot sharpness (2 = Retina). Use 3 for sharper close-ups |
| `settleMs` | 700 | How long to wait after each step before the screenshot |
| `output.width/height` | 1920×1080 | Use 2560×1440 for 1440p |
| `focusZoom` | 1.6 | How close the camera usually zooms on the thing being clicked |
| `maxZoom` | 1.8 | Closest the camera ever zooms in |
| `brand.footer` | Questions? Ask in #kala-pilot | Line on the closing card (a script can set its own `footer`) |

### Commands

| Command | Does |
| --- | --- |
| `npm run setup` | Downloads the browser used for recording and rendering |
| `npm run login` | Saves your Kala sign-in to `auth/` |
| `npm run login -- --as <name>` | Saves an impersonated sign-in for scripts with `account: <name>` |
| `npm run prep <spec>` | Runs only the script's `setup:` (clean up and fill data), without recording |
| `npm run record <spec>` | Clicks through the flow and saves screenshots (`-- --headed` to watch) |
| `npm run check <spec>` | Checks the screenshots for size and blank screens |
| `npm run render <spec>` | Builds the video (`-- --stills` for a quick 16-frame preview) |
| `npm run tutorial <spec> [<spec> ...]` | Record, check and render, for one or several scripts |

### Folder map

```
specs/       one script per tutorial
scripts/     login, record, check, render, tutorial (runs all three)
template/    the video design (fonts, RAVN logo, music); edit index.html/main.js to change the look
auth/        your saved Kala sign-in (private, don't share)
out/         finished videos
```
