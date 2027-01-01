# SO-WhaT

A web app for the SO-WhaT method: a standardized, quantitative SWOT analysis for decision teams, in person or remote. Each person lists factors privately, the lead merges them into one list, everyone scores each factor 0 to 3 without seeing anyone else's scores, and the app turns the scores into a recommendation with a consensus plot.

Method: Solanki, Kennedy & Shirke, *The SO-WhaT Analytical Analysis for Virtual Decision Teams* (ASEE 2022).

The app is plain HTML, CSS and JavaScript with **no build step**. It runs on **Firebase Hosting** with its **own Firebase project and Realtime Database** (free Spark plan). Unlike the earlier Supabase version, the free plan does not pause when the app sits unused.

## How a session works

| Phase | Who does what | Who can see what |
| --- | --- | --- |
| Lobby | The lead creates a session and shares the 6-character code or invite link. Up to 10 people. | Everyone sees who has joined. |
| Identify | Each person adds strengths, weaknesses, opportunities and threats, then presses "I'm done". | **Your own list only.** Not even the lead sees other lists yet. |
| Consolidate | The lead deletes duplicates, rewords and adds items (with undo). | Everyone sees the combined list. Only the lead edits it. |
| Score | Each person rates every item 0 (N/A) to 3 (High) and submits. Keys `0` to `3` score and move on. | **Your own scores only.** |
| Results | Verdict, recommendation score, consensus (NCV), SOWT index, quadrant, plot, category averages and a table of every factor with its spread. PDF, PowerPoint and CSV export. The lead can start a new analysis with the same team; teammates get a one-tap button to join it. | Everyone sees all scores. |

Comparative sessions (2 to 10 options) repeat Identify and Score per option and rank the options at the end. The lead can move on before everyone is finished (a dialog names who is missing), go back a phase, remove a member, and delete the session when done.

The "who can see what" column is enforced by the database rules, not just hidden on screen.

## Repo layout

| Path | What it is |
| --- | --- |
| `public/index.html` | Page shell and icons |
| `public/styles.css` | All styling, light and dark themes, mobile layout |
| `public/app.js` | Screens and interaction |
| `public/engine.js` | The SO-WhaT math (pure functions, tested in Node) |
| `public/teach.js` | Optional instructor view: class links, progress, statistics across teams |
| `public/sync.js` | Everything that talks to Firebase |
| `public/report.js` | PDF, PowerPoint (PptxGenJS, loaded on demand) and CSV exports |
| `public/firebase-config.js` | Public Firebase web config (**the only file to edit to connect**) |
| `database.rules.json` | Realtime Database security rules |
| `firebase.json`, `.firebaserc` | Firebase Hosting and project settings |
| `tests/` | Engine tests, security rules tests, and a three-browser end-to-end test |
| `.github/workflows/deploy.yml` | Runs the tests on every pull request; deploys when `main` changes (optional) |

## Create the Firebase project (one time, about 10 minutes)

In the [Firebase console](https://console.firebase.google.com/), signed in with the Google account that should own the app:

1. **Add project.** Name it `SO-WhaT`. Note the project ID Firebase suggests (for example `sowhat-1a2b3`): it becomes the web address `https://<project-id>.web.app`. Google Analytics is not needed. The free Spark plan is enough.
2. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable → Save.** Each browser signs in anonymously so the rules can tell people apart. Nobody sees a login.
3. **Build → Realtime Database → Create database.** Choose **United States (us-central1)** and **Start in locked mode**. The real rules are loaded in the deploy step.
4. **Project settings (gear) → General → Your apps → Web (`</>`).** Nickname `SO-WhaT web`, leave Firebase Hosting unchecked, **Register app**.
5. Copy `apiKey`, `authDomain`, `databaseURL`, `projectId` and `appId` from the `firebaseConfig` block into `public/firebase-config.js`. If `databaseURL` is missing, copy it from the top of **Realtime Database → Data** (it looks like `https://<project-id>-default-rtdb.firebaseio.com`).
6. Put the same project ID in `.firebaserc` in place of `PASTE_YOUR_PROJECT_ID`, and commit both files.

These config values are meant to be public. Access is controlled by `database.rules.json`.

## Deploy from your laptop

Needs Node.js 18 or newer.

```
npm install -g firebase-tools
firebase login
firebase deploy --only database     # loads the security rules (first time, and whenever they change)
firebase deploy --only hosting      # publishes the site; run again after any change
```

The command prints the live URL. `firebase deploy` with no options does both.

## Optional: deploy on merge

The GitHub Action deploys the rules and the site when a pull request is merged into `main`. It does nothing until you add a secret:

1. Firebase console → **Project settings → Service accounts → Generate new private key**. A JSON file downloads.
2. This repo → **Settings → Secrets and variables → Actions → New repository secret**. Name it `FIREBASE_SERVICE_ACCOUNT` and paste the whole JSON file.
3. Delete the downloaded JSON file from your laptop.

## Tests

```
npm install
npm test             # SO-WhaT math, including the MBA test session (HMN9A3) numbers
npm run test:rules   # security rules checks against the database emulator (needs Java 21+)
npm run test:e2e     # three people run a full session in Chrome (needs Playwright)
npm run serve        # run the whole app locally against emulators, at http://127.0.0.1:5000
```

When the page is opened at `127.0.0.1:5000` or `localhost:5000` (what `npm run serve` uses), the app talks to the local emulators automatically, so you can try changes without touching the live database.

## Privacy and data

- No email, password or real identity is collected. People type a display name.
- Data lives in the Firebase project's Realtime Database until the lead deletes the session from the Results screen. Download the PDF, PowerPoint or CSV first to keep a copy.
- **90-day cleanup.** Sessions and classes expire 90 days after creation. The rules then block new joins, and the next visitor's browser erases them (the free plan has no scheduled jobs, so nothing is erased while nobody visits). Sessions created before this feature are covered once their lead opens them again; delete older ones by hand.
- To wipe everything, delete the `sessions`, `classes`, `classKeys` and `expiry` nodes in **Realtime Database → Data**.

## Lead handoff

The lead can pass the role to any member from the lobby, the progress panel or the team button in the top bar. If the lead is offline for a full minute, any member can take over. The rules enforce both.

## Instructor view (optional)

**Open the instructor view** on the home page creates a class. Teams start from the class link or QR code (one person per team) and work as usual. Each team's lead's browser posts progress and, after results are revealed, category averages and factor averages to `classes/{CODE}/teams`. It also posts one unnamed row per person with their category averages and overall score, which **Statistics spreadsheet** turns into n, mean, SD and SE per team and option plus participant sheets for MANOVA and t-tests. Names and the score a person gave to a factor are never copied there, and the rules do not let an instructor read them, so independent scoring is not influenced by who is watching. Teams cannot see each other.

The instructor's access is the private link (**Copy my private link**). Anyone holding it can see and delete the class, and it cannot be recovered if lost.

## Free plan limits

Spark allows 100 people connected at once, 1 GB stored and 10 GB downloaded per month. A session is a few kilobytes, so a class or several teams at once fits comfortably.
