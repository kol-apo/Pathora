# Pathora

Most AI career tools for students stop at advice. Pathora does not: every career result ends in a **bridge** to three vetted professionals in that field, whom the student can book for a free video session.

| | |
| --- | --- |
| **Live site** | https://usepathora.vercel.app |
| Walkthrough video and report PDF | [Google Drive](https://drive.google.com/drive/folders/1RxAJ9gbegF_EfV8NSAhBJCtTp9mqG0jE?usp=sharing) (shared with ALU accounts) |
| Technical report | [Google Docs](https://docs.google.com/document/d/1G2iUN75wDklCgr0b6aTgqC6hUNHOCKNgLgTlknWemDQ/edit?usp=sharing) (shared with ALU accounts) |
| Designs | [Figma](https://www.figma.com/design/xgHTY50iOunFJr3s896yQ0/Pathora?node-id=0-1&t=TDUUwpzVr3hUhNx9-1) |
| Test results | [docs/testing/](docs/testing/README.md) |

**In a hurry?** Go to [Set up from scratch](#set-up-from-scratch). You need Node.js and a MongoDB database. Every other service is optional.

## Contents

1. [What it does](#what-it-does)
2. [Architecture](#architecture)
3. [Tech stack](#tech-stack)
4. [What you need](#what-you-need)
5. [Set up from scratch](#set-up-from-scratch)
6. [Environment variables](#environment-variables)
7. [Try the full journey](#try-the-full-journey)
8. [Without a Gemini key](#without-a-gemini-key)
9. [Tests](#tests)
10. [Other commands](#other-commands)
11. [Scheduled jobs](#scheduled-jobs)
12. [Deploying to Vercel](#deploying-to-vercel)
13. [Removing test data](#removing-test-data)
14. [Project structure](#project-structure)
15. [Troubleshooting](#troubleshooting)
16. [Limits, ethics and privacy](#limits-ethics-and-privacy)
17. [Screenshots](#screenshots)

## What it does

**Students**
- **Career Discovery:** Pathy, the guide, asks six questions. The student gets a career direction, a three-stage roadmap and other paths that fit.
- **The bridge:** every saved result recommends three mentors in its sector. Each card says why they were matched, shows their next open time and books it in one tap. If the sector has fewer than three mentors who can be matched, the page says so instead of showing fewer.
- **Pathy's chat:** after discovery, students can ask about their roadmap, applications, opportunities and mentors. Chats stay in the browser for 24 hours and are never stored on the server.
- **Mentors and opportunities:** search, filter and page through both. Opportunities are refreshed daily from four publishers' feeds, and each links to the publisher.
- **Sessions:** private 45-minute video calls in the browser, with cancelling, ratings and reminder emails. Calls are never recorded.

**Mentors** apply, set weekly hours, days off and minimum notice, confirm or decline requests, and record whether each session took place. Nine mentors from the partner NGO JointHub are listed first. They cannot be booked yet because their hours are not known.

**Admins** review mentors and set their interest profiles, manage opportunities, and see sessions, feedback and the study's measures. Students appear to them by participant code only.

## Architecture

```mermaid
flowchart TB
    subgraph Client["Client: the browser"]
        UI["Next.js pages and React components"]
        Call["Daily video call (daily-js)"]
    end
    subgraph App["Application: Next.js on Vercel"]
        API["Pages and API routes<br/>Auth.js sign-in, Zod validation"]
        Rules["Rules: discovery, matching,<br/>booking, video access, email"]
        Queries["Data layer: every query and access rule"]
        Cron["Daily cron jobs"]
    end
    subgraph Services["Outside services"]
        Gemini["Gemini (offline matcher if unavailable)"]
        Daily["Daily video"]
        Email["Brevo, or Resend"]
        Cloudinary["Cloudinary photos"]
        Feeds["Opportunity feeds"]
    end
    DB[("MongoDB Atlas<br/>12 collections")]

    UI --> API
    API --> Rules --> Queries --> DB
    Cron --> Rules
    Rules --> Gemini & Daily & Email & Cloudinary & Feeds
    Call <--> Daily
```

- **Client:** React pages. The browser never connects to the database or receives a server's API key.
- **Application:** pages, API routes and the rules, deployed together on Vercel.
- **Services:** every outside service is optional when running locally. See [Environment variables](#environment-variables).
- **Data:** MongoDB through Mongoose. The database diagram, rules and access controls are in [docs/data-model.md](docs/data-model.md).

### How the main rules work

| Question | Answer | Where |
| --- | --- | --- |
| **Who are the three mentors?** | Not the AI's choice. Answers become a score on five interest axes (Technical, Analytical, Commercial, Creative, People). Mentors in the result's sector who can be booked are ranked by **cosine similarity**, with ties broken by id, and the top three are saved. The same answers and mentors always give the same match. | [similarity.ts](lib/matching/similarity.ts), [bridge.ts](lib/db/queries/bridge.ts) |
| **Why cosine?** | It compares the direction of people's interests, not the size of their scores, so higher scores overall do not make someone closer to everyone. | [similarity.ts](lib/matching/similarity.ts) |
| **What stops two people booking the same time?** | Two checks. The server confirms the time is open. Then MongoDB's unique indexes allow only one active booking for each 15-minute block of a mentor's time, even when requests arrive at the same moment. | [bookings.ts](lib/db/queries/bookings.ts), [Booking.ts](lib/db/models/Booking.ts) |
| **Who can join a call?** | Only the booking's student and mentor, while it is confirmed and its room is open. Pathora creates one private room when the first person joins, and gives each person their own pass. | [video.ts](lib/db/queries/video.ts), [daily.ts](lib/video/daily.ts) |
| **What stops someone reading another person's data?** | The data layer checks who is asking. Students read only their own results. A mentor can read a result only when a booking links them, and never sees the answers. Research events hold a participant code and no user id. | [access.ts](lib/db/queries/access.ts) |

**How a booking becomes a call:** the student requests a time, the mentor confirms it, and the room opens 10 minutes before the start by default. Pathora checks the camera and microphone, the server creates or finds the room and issues a pass, and the call opens on the page. The room closes 15 minutes after the end. All times are stored in UTC and shown in local time.

## Tech stack

| Part | Version |
| --- | --- |
| Next.js (App Router), React | 14.2.35, 18.3.1 |
| TypeScript, Tailwind CSS | 5.7.3, 3.4.19 |
| MongoDB (Atlas) with Mongoose | MongoDB 7 or newer, Mongoose 9.9.2 |
| Auth.js (NextAuth) | 5.0.0-beta.32 |
| Zod (validation) | 4.4.3 |
| Daily (video, `@daily-co/daily-js`) | 0.94.0 |
| Gemini, through its OpenAI-compatible API | Set by `AI_MODEL` |
| Brevo (email; Resend as the alternative), Cloudinary (photos) | Their web APIs |
| Vitest, Playwright, autocannon (tests) | 3.2.7, 1.64.1, 8.0.0 |
| Hosting and daily jobs | Vercel |

## What you need

- **Node.js 22.14 or newer in the 22 series** (developed on 22.20). [.nvmrc](.nvmrc) is included, so with nvm you can run `nvm install 22` and `nvm use 22`. npm comes with Node.js.
- **Git**
- **A MongoDB 7 or newer database:** a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster, or Docker.

| Account | Needed for | Without it |
| --- | --- | --- |
| [MongoDB Atlas](https://www.mongodb.com/atlas) | The database, unless you use Docker | The app cannot run without a database |
| [Daily](https://dashboard.daily.co) | Video calls. The account may need a payment method, even on the free plan | Everything works up to joining, then the page says "Couldn't start the room. Please retry." |
| [Google AI Studio](https://aistudio.google.com/apikey) | Gemini | Discovery uses the [offline matcher](#without-a-gemini-key). Pathy's chat says it is unavailable |
| [Brevo](https://app.brevo.com) | Email | In development, emails are printed in the terminal |
| [Resend](https://resend.com) | Optional alternative to Brevo | Not needed |
| [Cloudinary](https://cloudinary.com) | Mentors' photo uploads | Uploads are off and initials are shown |
| [Google Cloud](https://console.cloud.google.com) | Optional "Continue with Google" | Email and password sign-in still work |

## Set up from scratch

Commands work in PowerShell, macOS and Linux terminals unless a step says otherwise.

### 1. Get the code and install

```bash
git clone https://github.com/kol-apo/Pathora.git
cd Pathora
npm ci
```

`npm ci` installs the exact versions in `package-lock.json`.

### 2. Create a database

Use your own empty database. Never use Pathora's production database. Choose one:

**A. MongoDB Atlas (free)**
1. Create an **M0** cluster at [mongodb.com/atlas](https://www.mongodb.com/atlas).
2. Under **Database Access**, add a user with read and write access. A password of only letters and numbers is easiest, because special characters must be URL-encoded.
3. Under **Network Access**, add your current IP address.
4. Choose **Connect**, then **Drivers**, and copy the connection string. Put `/pathora` before the `?`, as shown in `.env.example`.

**B. Docker**

```bash
docker run --name pathora-mongo -p 127.0.0.1:27017:27017 -d mongo:7
```

The connection string is `mongodb://localhost:27017/pathora`.

### 3. Create your settings file

```bash
# macOS, Linux or Git Bash
cp .env.example .env.local
```

```powershell
# Windows PowerShell
Copy-Item .env.example .env.local
```

Open `.env.local` and set two values:

1. `MONGODB_URI`: your connection string.
2. `AUTH_SECRET`: a random secret. This command makes one:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

Leave everything else as it is for now. `AI_PROVIDER="mock"` needs no key. For video calls, also set `DAILY_API_KEY`, then check it:

```bash
npm run check-video
```

This creates a short-lived private test room, issues two passes and deletes the room. It never prints the key or the passes.

### 4. Add sample data and indexes

```bash
npm run seed
```

This adds 12 sample mentors (three in each sector) with weekly hours, a sample student and admin, and the verified programmes. It also builds the indexes, including those that stop double booking, **so do not skip it**. It is safe to run again. The sample accounts have no passwords, so nobody can sign in as them; you will make your own accounts below.

The seed refuses to run when `NODE_ENV` is `production` or the database is Pathora's production one. `npm run seed -- --fresh` **deletes the application's existing data first**, so only use it on a database you can lose.

To add current opportunities (optional; needs internet):

```bash
npm run fetch-opportunities
```

### 5. Start the app

```bash
npm run dev
```

Open **http://localhost:3000**. The first visit to each page is slow while it is built. For a faster production version, stop the dev server and run `npm run build`, then `npm start`.

## Environment variables

[.env.example](.env.example) lists them all, with where to get each one. Restart the app after changing one. **Never commit `.env.local`**; git ignores it.

| Variable | When you need it | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Always | Database connection string |
| `AUTH_SECRET` | Always | Signs people's sessions |
| `AUTH_TRUST_HOST` | Running locally | Keep it as `true`, as in `.env.example`, so sign-in accepts the local address. **Left empty, it stops sign-in working.** Vercel does not need it |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google sign-in | Both are needed |
| `AI_PROVIDER` | Optional | `mock` (offline, the default) or `openai-compatible` |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Gemini or another live model | All three are needed |
| `AI_TIMEOUT_MS`, `AI_JSON_MODE` | Optional | Longest wait for a reply, and whether to ask for JSON |
| `DAILY_API_KEY` | Video calls | Creates rooms and passes, on the server only |
| `SESSION_JOIN_EARLY_MINUTES` | Optional | How early a call opens: a whole number from 0 to 30. Any other value uses the default of 10 |
| `BREVO_API_KEY`, `EMAIL_FROM` | Email with Brevo | `EMAIL_FROM` must be a sender you verified with Brevo |
| `RESEND_API_KEY` | Email with Resend | Used only when there is no Brevo key. Also uses `EMAIL_FROM` |
| `APP_URL` | Email, locally and deployed | The site's address, for links in emails. Use `http://localhost:3000` locally, and the site's own `https://` address when deployed. Without it, booking and reminder emails are skipped, unless Vercel provides the address |
| `CRON_SECRET` | Scheduled jobs | Protects both cron routes |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Photo uploads | All three are needed |
| `PRIVACY_CONTACT_EMAIL` | Recommended in production | The contact shown on the privacy page |

Do not set these yourself: Node.js and Vercel set `NODE_ENV` and `VERCEL_PROJECT_PRODUCTION_URL`, and the tests set `PATHORA_E2E` and `NEXT_DIST_DIR`. For browser tests only, `E2E_DEV=1` uses the dev server and `E2E_WEBKIT=1` adds WebKit. Set those two in the terminal, not in `.env.local`.

## Try the full journey

You will use three accounts: an **admin**, a **mentor** and a **student**. Keep each signed in separately by using three browsers, or three profiles of one browser. Two private windows of the same browser usually share a sign-in, so they will not work. Use a different email for each account. The addresses do not need to be real when email is off. Passwords need at least eight characters, with a letter and a number.

### 1. Create the first admin

1. In the **admin** browser, sign up at http://localhost:3000/signup. You can stop at the consent page.
2. In a second terminal, in the project folder, run this with the email you used:

   ```bash
   npm run make-admin -- admin@example.com
   ```

3. Open http://localhost:3000/admin. The new role works straight away. (If it does not open, sign in again at http://localhost:3000/signin.)

Nobody can choose the admin role when signing up. It can only be given by someone with access to the database.

### 2. Apply as a mentor

1. In the **mentor** browser, open http://localhost:3000/become-a-mentor, create an account and return to the application.
2. Choose the **Technology** sector and **your own timezone**. If yours is not listed, choose one with the same time as yours now. Complete the other required fields (the "About you" text needs at least 80 characters), agree to the code of conduct and submit.

### 3. Approve the mentor

1. In the **admin** browser, open **Mentors** (http://localhost:3000/admin/mentors) and find the application.
2. Set the interest profile to these values. With the sample data and the answers in step 5, this mentor is matched **first**:

   | Technical | Analytical | Commercial | Creative | People |
   | ---: | ---: | ---: | ---: | ---: |
   | 1.00 | 0.20 | 0.10 | 0.70 | 0.00 |

3. Choose **Approve**.

### 4. Open the mentor's hours

In the **mentor** browser, open http://localhost:3000/mentor/availability:

1. Select several hours, **including the next few hours today**. If it is late, include tomorrow too. Next to each other, hours join up, so students can start at any quarter hour inside them that leaves time for the full session.
2. Set **Minimum notice** to **10 minutes** so a call can be tested soon.
3. Choose **Save changes**. The page should say students can book you.

### 5. Discover, match and book

In the **student** browser:

1. Sign up and agree to the consent form. You are taken to the dashboard.
2. Choose **Speak with Pathy** and give these answers:

   | Question | Answer |
   | --- | --- |
   | Where you are now | I know what I want but need guidance on how to get there |
   | Interests (choose both) | Building and creating things; Technology, systems, and how things work |
   | Work style | I like building things people actually use |
   | Strength | Figuring out why something isn't working |
   | Vision | Creating things that exist in the world |
   | Field of study | Computer Science |

3. Wait until Pathy finishes reviewing your answers and the chat opens, so your result is saved. Then open the dashboard. Under **Matched to your path**, your mentor is **Closest match**. The card shows **Why this mentor** and **Next available slot**. (With a live AI model, check that your result's sector is Technology. The model can choose another sector; the offline matcher always chooses Technology for these answers.)
4. Choose **Book this slot**. To pick another time, choose **See profile and other times**.

### 6. Confirm and join

1. In the **mentor** browser, refresh the mentor console (http://localhost:3000/mentor) and confirm the request.
2. Open the **Session room** in both browsers: from the mentor console, and from the student's **Sessions** page. Before it opens, each page says "Session opens at HH:MM". With the default setting, it opens 10 minutes before the start. The page updates by itself.
3. Choose **Join the call** in each browser and allow the camera and microphone. This step needs `DAILY_API_KEY`. On one computer, the second browser may say the camera is in use. If so, choose **Join without camera and microphone** there, or use a second device on the live site: a phone cannot use its camera on a computer's `http://` local address.
4. After the end time, the mentor can record that the session took place, and the student can rate it on **Sessions**.

## Without a Gemini key

With `AI_PROVIDER="mock"`, or if a live model fails, discovery uses Pathora's **offline matcher**:

- It adds up points from the student's answers to choose a sector, then uses that sector's prepared career direction, roadmap and other paths. The same answers always give the same result.
- It is also the safety net for a bad key, a timeout, a rate limit, or a reply that is still invalid after one retry. The student always gets a result.
- The result records that the matcher made it (`provider: "mock"`, `model: "rule-based-v1"`). When it replaced a failed live model, it is also saved as `schemaValid: false`. Results made with `AI_PROVIDER="mock"` are saved as valid, so check the models that `npm run report` lists before reporting on Gemini.
- **The bridge works the same way.** The five-axis profile always comes from the answers, not from the model. A live model can choose a different sector, though, and mentors are matched within that sector.
- **Pathy's chat needs a live model.** Without one, it says the chat is unavailable.

To use Gemini, get a key from [Google AI Studio](https://aistudio.google.com/apikey), then set these in `.env.local` and restart. Available models change, so check the model name in Google AI Studio.

```
AI_PROVIDER="openai-compatible"
AI_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai"
AI_MODEL="gemini-3.5-flash-lite"
AI_API_KEY="your-key"
AI_TIMEOUT_MS="45000"
```

On Gemini's free tier, Google may use what is sent to improve its products and people may review it. Use made-up answers when testing.

## Tests

The commands in this table need no database, keys or `.env.local`. The tests that need a database start a temporary in-memory MongoDB, downloading it the first time they run, so allow a few minutes and an internet connection. The app tests also switch off AI, Daily, email and Cloudinary, even if `.env.local` has real keys. **No command in this table uses your real database or sends email.**

| Command | What it checks |
| --- | --- |
| `npm run lint` | Code style and common mistakes |
| `npx tsc --noEmit` | Types (after `npm run dev` or `npm run build` has run once) |
| `npm test` | **Unit tests (Vitest).** Every check in `scripts/verify.ts`, reported one by one, plus join times, Daily rooms and passes, the production guard, match reasons, search, paging, next open times and the baseline comparison |
| `npm run verify` | The original unit checks on their own. Vitest runs the same code |
| `npm run test:integration` | **Integration tests (Vitest)** for test-data removal, server-side filtering and index use |
| `npm run verify:db:local` | **Integration checks** for bookings, simultaneous requests, the bridge, video access, privacy, account deletion and reports |
| `npm run test:e2e` | **Browser tests (Playwright)** of complete journeys in Chrome, Edge, Firefox and an Android-sized screen |

`npm run verify:db` runs the same checks as `verify:db:local`, but on the database in `.env.local`. It adds test records and then removes them, and refuses to run on Pathora's production database. Use `verify:db:local` unless you have a reason not to.

### Browser tests

They need Google Chrome and Microsoft Edge to be installed, plus Playwright's Firefox:

```bash
npx playwright install firefox
npm run test:e2e
npm run test:e2e -- --project="Chrome (Windows)"   # one browser
npm run test:e2e -- video                          # one group of tests
```

Always use `npm run test:e2e` rather than `npx playwright test`, which would not set up the temporary database. Port 3077 must be free. The report is saved to `tests/e2e/report/`. Daily is off in these tests, so they check everything up to the call itself, including the camera messages and Retry. Test a real call on two devices too.

### Load test: 200 students at once

```bash
npm run test:load               # 15 seconds for each route
npm run test:load -- --quick    # 8 seconds for each route
```

This uses [autocannon](https://github.com/mcollina/autocannon). It builds the app, then starts it on port 3078 with a temporary database and 200 signed-in students:

- **Reads:** 200 connections, each a different student, on mentors, search, a profile, open times, opportunities, the dashboard, the Mentors page and Sessions.
- **Booking:** 200 students request the same time, and exactly **one** must get it. Then 200 students request different times, and **all 200** must succeed.

It fails on any error, timeout or wrong booking, but not on speed. The app, database and students share one computer, so **its times are not the live site's**. It only runs on your computer: there is no option to point it at another site, so it cannot load the live one. Run only one copy at a time, and not alongside the browser tests, because both use the `.next-e2e` folder. Results are saved to [tests/load/results/](tests/load/results/).

### Compare with a plain Gemini response

```bash
npm run compare-baseline                          # the sample answers
npm run compare-baseline -- path/to/answers.json  # your own made-up answers
```

This sends the same answers to the same model in two ways: through Pathora's discovery, and as a plain question with none of Pathora's prompt. It saves both as JSON and Markdown in `data/evaluations/`, which git ignores. It needs the Gemini settings above, makes two or three AI requests, and **never connects to a database**. To write your own answers, copy [scripts/data/sample-answers.json](scripts/data/sample-answers.json). Each number is an option's position in [lib/discovery/questions.ts](lib/discovery/questions.ts), counting from 0.

- If Gemini did not produce both results, the files are marked **NOT COMPARABLE** and the command fails. Pathora's offline result is never shown as Gemini's.
- **It does not test the verified programmes list.** Pathora's discovery prompt does not use that list; only Pathy's chat does.
- One comparison is only an example. For a finding, use several sets of answers and repeat each one.
- Use made-up answers, never a participant's.

### Page speed

```bash
node tests/performance/lighthouse.mjs http://localhost:3000
```

This needs Google Chrome and the app to be running. Use `npm start` rather than `npm run dev` for meaningful results.

## Other commands

| Command | What it does |
| --- | --- |
| `npm run make-admin -- you@example.com` | Makes an existing account an admin |
| `npm run create-indexes` | Adds any missing indexes. It never removes an index or changes data, so it is safe for production |
| `npm run check-video` | Checks that Daily accepts the key, room settings and passes |
| `npm run fetch-opportunities` | Reads the opportunity feeds now |
| `npm run report` | Shows the study's measures. Read-only |
| `npm run import-jointhub` | Adds or updates JointHub's mentors. An admin must exist first |
| `npm run remove-test-data` | Shows which test data would be removed. [Read this first](#removing-test-data) |
| `npm run db-fingerprint` | Shows the fingerprint used to recognise the production database, without connecting or showing the address |

These use the database in `.env.local`, except `check-video`, which does not use one, and `db-fingerprint`, which does not connect. To check the research prompt specification, run `pip install -r prompts/requirements.txt` once and then `python prompts/validate_prompt.py` (Python 3.10 or newer; on macOS or Linux, use `python3`).

## Scheduled jobs

Vercel runs these once a day ([vercel.json](vercel.json)). On Vercel's free plan, a job can start later within its hour.

| Time (UTC) | Route | Job |
| --- | --- | --- |
| **05:00** | `/api/cron/reminders` | Emails both people about confirmed sessions in the next 24 hours, once per session. A session confirmed after the job has run may get no reminder if it starts before the next one |
| **06:00** | `/api/cron/opportunities` | Reads the opportunity feeds and saves new listings |

Both refuse any request without `CRON_SECRET`. To run one locally, set `CRON_SECRET` in `.env.local` to a long random value, restart the app, then replace `YOUR_SECRET` below with it. **If email is on, the reminders job sends real emails**, so use a database that has only test sessions.

```bash
# macOS, Linux or Git Bash
curl -H "Authorization: Bearer YOUR_SECRET" http://localhost:3000/api/cron/reminders
curl -H "Authorization: Bearer YOUR_SECRET" http://localhost:3000/api/cron/opportunities
```

```powershell
# Windows PowerShell
$headers = @{ Authorization = "Bearer YOUR_SECRET" }
Invoke-RestMethod http://localhost:3000/api/cron/reminders -Headers $headers
Invoke-RestMethod http://localhost:3000/api/cron/opportunities -Headers $headers
```

## Deploying to Vercel

**For a new copy of Pathora:**

1. Create an Atlas cluster in its own Atlas project. Vercel's addresses change, so allow `0.0.0.0/0` under **Network Access** and use a long, unique database password.
2. With that database in `.env.local`, build the indexes with `npm run create-indexes`. For a demo with sample mentors, run `npm run seed` instead. The seed also adds the programmes Pathy can name.
3. Before real people use the site, run `npm run db-fingerprint` and add the result to `PRODUCTION_FINGERPRINTS` in [lib/db/production.ts](lib/db/production.ts). The seed and `verify:db` will then refuse to run on that database. Every cluster in the same Atlas project is protected too, so keep development databases in another project.
4. Import the GitHub repository into Vercel. It detects Next.js, so no build settings are needed.
5. Under **Settings → Environment Variables**, add these for **Production**:
   - **Required:** `MONGODB_URI`, `AUTH_SECRET`, `APP_URL` (such as `https://your-site.vercel.app`) and `CRON_SECRET`.
   - **For each service you use:** `DAILY_API_KEY`, `BREVO_API_KEY` and `EMAIL_FROM`, the three `CLOUDINARY_*` values, the `AI_*` values, and the two `AUTH_GOOGLE_*` values.
   - **Recommended:** `PRIVACY_CONTACT_EMAIL`.
6. Deploy. **A changed variable only takes effect after a new deployment**, so redeploy after each change.
7. For Google sign-in, add `https://your-site.vercel.app/api/auth/callback/google` to the Google client's redirect addresses. For local use, also add `http://localhost:3000/api/auth/callback/google`.
8. Make a real call on two devices before relying on video.

**When updating an existing copy,** run `npm run create-indexes` with the production database before deploying code that needs new indexes. Never run the seed or tests on production.

## Removing test data

`npm run remove-test-data` finds test accounts in the database in `.env.local`. **By default, it only shows what would change.**

```bash
npm run remove-test-data                                   # show only
npm run remove-test-data -- --also test1@gmail.com         # also include accounts you name (comma-separated)
npm run remove-test-data -- --confirm                      # make the changes
```

- **What counts as a test account:** addresses ending in `@pathora.test`, plus any named with `--also`. Accounts at `example.com`, `example.org` and `example.net` are listed for you to check, but only removed if you name them. JointHub mentors and real admins are never removed.
- **Real students' records are kept.** A test mentor who has been booked by, or recommended to, a real student is **suspended instead of deleted**. Students can no longer find or book that mentor, and the records stay. Sessions that have not ended are marked for you to follow up; **the script does not cancel them**.
- **Results with no known owner** count as real, so the mentors recommended on them are also kept.
- **Test students' records are deleted,** including any bookings with real mentors. Those mentors' ratings and session counts are then corrected.
- **The bridge is protected.** The script shows how many mentors each sector would have left. If a sector would drop below three, it stops unless you add `--accept-bridge-gap`. Students in that sector would then get no matches on new results, and existing results could show fewer mentors.
- **A backup is made first** in `data/backups/`, which git ignores. It holds personal data and password hashes, so keep it private and delete it securely when it is no longer needed. There is no automatic restore: make an Atlas backup too, or use `mongodump`.

Run it when the site is quiet, and check the list before using `--confirm`.

## Project structure

```
app/                      Pages and API routes (Next.js App Router)
  (student)/              Dashboard, mentors, profiles, discovery, opportunities, sessions
  session/[id]/           The video session room
  mentor/, admin/         The mentor and admin consoles
  become-a-mentor/        The mentor application
  welcome/                Research consent
  privacy/, account/      Privacy information, and account deletion
  api/                    API routes, including bookings, discovery, sessions and cron jobs
components/               Interface components, grouped by area
  discover/MatchBooking   Why this mentor, next slot and one-tap booking
  sessions/               Session list, session room and call
lib/
  ai/                     Prompts, model connection, validation, offline matcher and baseline
  booking/                Open times, time zones and the hours editor's rules
  db/models/              The 12 Mongoose models and their indexes
  db/queries/             Every query and access rule
  db/production.ts        Keeps sample data out of production
  db/testData.ts          Finds and removes test data
  discovery/              The six questions and how answers are scored
  matching/               Cosine similarity, ranking and match reasons
  video/                  Daily rooms and passes, join times and messages
  email/, media/          Email (Brevo or Resend) and photos (Cloudinary)
  opportunities/          Feed reading and sources
  research/               Consent, privacy text, participant codes and verified programmes
scripts/                  The commands in this README
tests/
  unit/                   Unit tests (Vitest)
  integration/            Integration tests on a temporary database (Vitest)
  e2e/                    Browser tests (Playwright)
  load/                   The 200-student load test and its results
  performance/            Page speed tests and results
  safeEnv.ts              Switches off outside services during tests
prompts/                  The research prompt specification and its validator
docs/                     Data model, test results and screenshots
vercel.json               Scheduled jobs
SETUP.md                  More about the data, reports and what each check proves
```

**Good places to start:** [slots.ts](lib/booking/slots.ts), [bookings.ts](lib/db/queries/bookings.ts), [bridge.ts](lib/db/queries/bridge.ts), [similarity.ts](lib/matching/similarity.ts), [discovery.ts](lib/ai/discovery.ts) and [daily.ts](lib/video/daily.ts).

## Troubleshooting

### Video

| What you see | What to do |
| --- | --- |
| **Session opens at HH:MM** | The room is not open yet. The page follows the server's clock and updates by itself. Change `SESSION_JOIN_EARLY_MINUTES` if you need a different opening time |
| **Allow camera and microphone** | Use the camera or lock icon beside the address bar to allow both, then choose **Try again**. Also check the computer's or phone's privacy settings. On Windows, see **Settings → Privacy & security → Camera** and **Microphone** (**Settings → Privacy** on Windows 10). On a Mac, see **System Settings → Privacy & Security** |
| **Your camera or microphone is in use** | Close other calls, apps and browser tabs. When testing on one computer, choose **Join without camera and microphone** in the second browser |
| **This browser can't use your camera or microphone** | Browsers only allow them on `https://` or `http://localhost`. A local network address such as `http://192.168.1.5:3000` will not work |
| **Couldn't start the room. Please retry.** | Retry once. If it still fails, look for `[video]` in the terminal (or **Vercel → Logs**): it gives the cause. `DAILY_API_KEY is not set` means it is missing: add it, then restart or redeploy. HTTP 401 or 403 means Daily refused the key: check the key and account. Then run `npm run check-video`. It tests the key in your `.env.local`, not the one on Vercel |
| **You were disconnected** | You may have joined from another tab or device. Each person can have one connection, and the newest one is kept. Choose **Retry** to return to this one |
| **The connection was lost** | Check the internet connection. Some networks block video calls, so try a mobile hotspot |

### Times and bookings

- **A time looks wrong:** mentors set their hours in the timezone on their profile. Students see times in their device's timezone, so check both. Times are stored in UTC, and changes to daylight saving time are handled.
- **No open times:** check the mentor's hours, days off, minimum notice (one day by default) and timezone. A start must leave time for the full session.
- **"We're still vetting..." instead of matches:** that sector needs three approved mentors who take bookings and have an interest profile. Run `npm run seed` on your development database.
- **The new mentor is not matched:** check that their sector is the same as the student's result, then compare their interest profile with [step 3](#3-approve-the-mentor). A saved result keeps its first three mentors, so complete discovery again after adding a mentor.

### MongoDB

- **The connection fails or times out:** in Atlas, check that your **current** IP address is under **Network Access** (it can change, for example when you switch networks), and that the cluster is not paused.
- **`bad auth`:** check the database user's name and password, which are not your Atlas sign-in. URL-encode special characters in the password (`@` becomes `%40`).
- **`querySrv` errors:** your network may be blocking this type of DNS lookup. Try another network.
- **`Refused: MONGODB_URI points to the production database`:** this protects real data. Use your own development database.

### Email

- **In development with no email key,** emails are printed in the terminal running `npm run dev`, including password reset links. Booking emails also need `APP_URL`, which `.env.example` sets. With `npm start` or on Vercel, the email's contents are never printed.
- **Email is on but does not arrive:** check spam, check that `EMAIL_FROM` is verified with Brevo, and look for `[email]` in the logs. Without its own verified domain, Resend can only email the account owner.

### Everything else

- **Sign-in fails, or the log says `UntrustedHost`:** set `AUTH_TRUST_HOST="true"` in `.env.local` and restart. An empty value (`""`) causes this error too.
- **You see the sign-in page just after creating an account, or the log says `MissingCSRF`:** the account was created, so sign in with the same email and password. Pathora already tries once more by itself, so this should be rare. It can happen if the form is submitted while the page is still loading. If you were applying as a mentor, go back to `/become-a-mentor` after signing in.
- **The log says `MissingSecret`:** set `AUTH_SECRET` and restart.
- **Port 3000 is in use:** stop the other app, or run `npm run dev -- -p 3001` and use that port in every local address, including `APP_URL`.
- **Install warnings or errors:** check that `node --version` shows 22.14 or newer in the 22 series.
- **A test cannot download MongoDB or a browser:** check the internet connection and whether a firewall or proxy is blocking the download, then run it again.

## Limits, ethics and privacy

- **Two prompts.** The live app uses [lib/ai/prompt.ts](lib/ai/prompt.ts). [prompts/discovery.json](prompts/discovery.json) is a separate research specification written for Claude. It is checked offline and the app does not use it. Its validator rejects programmes outside the verified list, but **the live discovery result does not have that check**. Pathy's chat is given the list and told to name only programmes or opportunities it has been given. That is an instruction to the model, not a guarantee.
- **Programme links.** Some verified programmes link to an organisation's homepage because the exact page was not certain. They must be checked before the study begins.
- **Search speed.** Filters and the mentor sort orders use indexes, and so do opportunities sorted by deadline. A part-word search cannot use a normal index, so it checks every record left after the filters. Undated opportunities are sorted in memory. Both suit the current amount of data.
- **Comparing bridge results.** One-tap booking skips the mentor's profile, so it records a booking but not a profile view. `resultsBooked` can now be higher than `resultsViewed`. Report results from before and after this release separately.
- **Consent.** The consent wording in [lib/research/consent.ts](lib/research/consent.ts) is marked as a draft until the approved wording is added. People must be 15 or older, or have a guardian or supervisor.
- **Privacy.** This repository contains no participant data, and git ignores research exports, backups and evaluations. Research events hold a participant code and no user id, and deleting an account removes them. The code never turns on call recording, and the database has nowhere to store one. Daily receives a first name for students and a display name for mentors, plus whether they are the student or the mentor, but no Pathora account id.

More detail: [data model](docs/data-model.md), [prompt specification](prompts/README.md) and [setup and checks](SETUP.md).

## Screenshots

These show the app with sample data. Some were taken before the latest update, so the match cards and session room look slightly different now.

| Students | Mentors and admins |
| --- | --- |
| [Landing page](docs/screenshots/01-landing.png) ([full page](docs/screenshots/02-landing-full.png)) | [Mentor application](docs/screenshots/16-mentor-application.png) |
| [Sign up](docs/screenshots/03-sign-up.png) and [consent](docs/screenshots/04-consent.png) | [Mentor availability](docs/screenshots/17-mentor-availability.png) |
| [New student's overview](docs/screenshots/05-overview-new.png) | [Mentor console](docs/screenshots/18-mentor-console.png) |
| [Pathy's questions](docs/screenshots/06-pathy-questions.png), [review](docs/screenshots/07-pathy-reviewing.png) and [chat](docs/screenshots/08-pathy-chat.png) | [Mentor profile](docs/screenshots/19-mentor-profile-links.png) |
| [Roadmap](docs/screenshots/09-roadmap.png) | [Admin: reviewing a mentor](docs/screenshots/20-admin-mentor-review.png) |
| [Mentors](docs/screenshots/10-mentors.png) and a [JointHub profile](docs/screenshots/11-partner-profile.png) | [Admin: overview](docs/screenshots/21-admin-overview.png) |
| [Booking](docs/screenshots/12-booking.png), [overview](docs/screenshots/13-overview.png) and [sessions](docs/screenshots/14-sessions.png) | [Admin: opportunities](docs/screenshots/22-admin-opportunities.png) |
| [Opportunities](docs/screenshots/15-opportunities.png) | |

![The student's overview, with their next session, direction and three matched mentors](docs/screenshots/13-overview.png)
