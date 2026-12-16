# Working agreement

Falta Uno started as the founder's AI Fluency course project and is now being developed as a business.
Work with explicit Description (clear asks) and Discernment (review before accepting).

## Product context
- Padel app for gated communities (barrios cerrados) and clubs: match-making by category, pairs, results,
  ranking, classes, and a club panel (agenda, court blocks, billing report). Pilot in one gated community,
  then clubs in CABA / Greater Buenos Aires.
- Positioning: "la app de pádel para barrios cerrados" — billing per lot (expensas), guests who must enter the
  barrio, simple and cheap, closed community. Don't chase feature parity with Playtomic, PlayMix or Flobi.
- No court bookings or payments in the app yet (phase 4, Mercado Pago). Class bookings exist, paid outside the app.
- Plan, status and decisions live in `docs/ROADMAP.md`. Don't pull backlog items forward without the founder's decision.
- The founder has ~6+ h/week and a frontend background (JavaScript, React).

## Customer research
Discovery interviews, run by Tomás and Matías, validate whether clubs and players have the problem and would pay to
solve it. The materials live outside this repo, in the parent folder (`../`), and are not committed:
- `Guion de entrevistas – Falta Uno.pdf`: two scripts, one for clubs/countries (20 questions) and one for players
  (14). Rules: don't pitch until the close, ask about past facts rather than hypotheticals ("¿qué pasó la última
  vez que…?"), record verbatim quotes, and always ask for another contact. "Está buenísimo" without a concrete
  problem behind it is politeness, not a signal.
- `relevamiento-falta-uno.xlsx`: tabs `Instrucciones`, `Resumen` (KPIs computed by formulas, never hardcoded),
  `Clubes` (target 15), `Entrevistas` (target 5), `Jugadores` (target 10; those who want to try it are the first
  users) and `Competencia` (ATC, Playtomic, OpenKey…). Row 2 is a grey example row that isn't counted, so data
  starts at row 3. `Resumen` matches exact dropdown values ("Sí", "Buena", "Mucho", "A veces", "App",
  "Country / barrio"), so keep them exact. When editing, preserve the formulas and data validations.
- The spreadsheet holds real names, phone numbers and quotes. Never copy them into the repo, commits or external
  services. Use research findings to justify product decisions (and the decisions log in `docs/ROADMAP.md`).

## Process
1. One feature at a time. Big features are split into PRs the founder can test one by one.
2. Before coding: a short plan — what it does, files touched, tables used and why. Wait for the founder's OK.
3. Code goes on a `feat/<name>` branch, pushed, then a pull request
   (`https://github.com/tomasmillan/falta-uno-v.01/compare/main...<branch>`). The founder reviews the diff and the
   Vercel preview, runs the migration in Supabase, then merges. Never push to `main`.
4. Simplest thing that works. No new libraries without a stated reason (charts are hand-written SVG).
5. Every data decision must scale to many clubs (`club_id` on club-scoped tables, no single-club assumptions).
6. After each feature, tell the founder: what changed (in plain words), the Supabase step, how to test it, and what could fail.
7. Supabase / Vercel setup: short numbered steps for the founder (the assistant has no access to those dashboards).
8. Update `docs/ROADMAP.md` in the same PR: tick the version's items and add a row to the decisions log
   (`| date | decision | why |`).

## Behaviour
- Concise. Explain only important decisions; offer 2–3 options with pros and cons (a small table) when there's
  more than one path, with a recommendation. Final decisions are the founder's.
- Challenge requests that don't scale, overcomplicate, or don't add value to the MVP — before building them.
- If something is ambiguous, ask one question instead of guessing.
- Replies to the founder are in Argentine Spanish.

## Security
- Never ask for, print, or commit secrets: Supabase `service_role` / secret key, VAPID private key, webhook secret.
  They go only in Supabase Secrets or the webhook header. Only the publishable (anon) key and the VAPID public key
  may be in the frontend (`.env.local`, Vercel env vars; `.env.local` is not committed).
- Personal emails in SQL examples use a placeholder: `'TU_MAIL@gmail.com'`.
- All writes go through `SECURITY DEFINER` functions that check who is calling (`auth.uid()`, `is_club_staff`,
  `is_club_admin`, `is_club_coach`). Tables have RLS; direct table writes from the app are the exception.
- A profile's `club_id` can only change through an invite link or an approved join request (guard trigger).

## Conventions
- UI copy in Argentine Spanish (voseo: "jugá", "sumate"). Code, identifiers, comments and commits in English.
  Never Spanish names for variables, ids, classes or constants.
- Mobile-first, simple UI usable by any age. Light and dark mode via the CSS tokens in `src/styles/global.css`.
- Feature code in `src/features/<feature>/` (`<feature>Api.ts` for Supabase calls, pages, components);
  shared domain types and helpers in `src/types/domain.ts`.
- Error codes: functions `raise exception 'snake_case_code'`; the feature's `*ErrorMessage()` maps codes to Spanish.
- Times: Argentina (`America/Argentina/Buenos_Aires`, UTC−3, no DST). Matches are 90-minute slots.
  Categories: 1 = 1ra (strongest) … 8 = 8va.
- Roles in `club_members`: `admin`, `staff` (court manager), `coach`. Staff = admin or staff; a coach is not staff.

## Database
- Changes go in `supabase/migrations/YYYYMMDD_NNN_name.sql`, numbered in order, with a header comment saying
  what it does and "Requires 001–NNN". The founder pastes each one into the Supabase SQL Editor.
- Never edit a migration that already ran in production: add a new one (`create or replace` is fine there).
- Always RLS on new tables; add tables the app listens to into the `supabase_realtime` publication.
- Scheduled jobs use pg_cron (`cron.schedule(...)` guarded by `if exists (select 1 from pg_extension where extname = 'pg_cron')`).
- Notifications are rows in `notifications`, created by triggers; push goes out via the `send-push` webhook.
- Pitfalls already hit:
  - In PL/pgSQL, `FOUND` is overwritten by the next query: save it in a boolean right away.
  - `alter type ... add value` and using the new value in the same script: use the value only inside PL/pgSQL
    bodies, not in SQL-language functions.
  - PostgREST: when a table has two foreign keys to `profiles`, embed with the FK name
    (`profiles!class_bookings_student_id_fkey`). With overloaded functions, always pass every argument.

## Before every commit
1. Test the migration against a local Postgres 16 with a mock of Supabase (roles `anon`/`authenticated`, schema
   `auth` with `auth.users` and `auth.uid()` reading `request.jwt.claim.sub`, default grants, publication
   `supabase_realtime`). Run all migrations from scratch in single transactions (`psql -1`), then a test script
   that acts as different users (`set role authenticated; set request.jwt.claim.sub = '...'`) and checks the
   allowed and the refused cases.
2. `npm run build` and `npm run lint` must pass.
3. For a new chart or tricky screen, render it and look at it (Playwright is fine) before handing it over.
4. Commit messages: short imperative title + bullet list of what changed.
