# Roadmap

## v0.1 — Match-making pilot (current)

Goal: neighbours in one gated community use it to complete their matches. Court booking stays in the community's existing system (OpenKey); Falta Uno makes sure the four players are confirmed before anyone books.

1. [x] Project base: React + TypeScript + Vite, folder structure, README
2. [ ] Accounts: Supabase project and Vercel deployment connected to this repo
3. [ ] Auth and profile: sign in with Google (email and other providers later); name, category (8va–1ra), preferred side, WhatsApp
4. [ ] Matches: create a match, list open matches with "Falta 1" badge, join and leave, live updates (Supabase Realtime)
5. [ ] Share and ship: "Share on WhatsApp" link per match; deployed URL tested with 3–4 players

Success: 10 real players, 5 matches completed through the app in the first two weeks.

## v0.1.1 — Create match improvements

- [x] Clubs table; every match and profile belongs to a club
- [x] Court optional ("a definir") and editable by the creator after booking
- [x] 90-minute booking slots
- [x] Warning when a similar open match already exists
- [x] Schedule conflicts blocked: a player in two matches at once, or two matches on the same court and slot

## v0.1.2 — Installable app

- [x] Web app manifest and icons (Android, iPhone, desktop)
- [x] One-time "install the app" card with per-phone instructions

## v0.1.3 — Match invitations

- [x] Invite players you've already played with (same club) from the match screen
- [x] "Te invitaron" inbox with live badge; accept joins with the usual capacity and schedule rules
- [x] WhatsApp message link to nudge the invitee
- Later: friend network, automatic notifications (push, email, WhatsApp API)

## v0.2 — Club version: billing (done)

Built from the court manager's interview (Nov 2026): his biggest pain is the manual Excel of who played, guests of members that never get billed, and lights usage.

- [x] Staff roles per club (admin, court staff)
- [x] Courts as a fixed list per club (with or without lights); old typed courts linked automatically
- [x] Member unit (lote / UF) in the profile
- [x] Named guests and the member responsible for them
- [x] End-of-day close: played / not played and lights
- [x] Manual walk-in matches
- [x] Billing report by day / week / month: totals, per-member summary, detail, CSV for Excel

## v0.2.1 — Club version: daily agenda (in review)

- [x] Agenda grid for staff: courts × slots, confirmed / to confirm / with open spots / blocked / free
- [x] Court blocks with reason and end time (maintenance, rain, class, event); blocked courts can't be picked
- [x] Staff confirms courts; changing court or time resets the confirmation; players see the status
- [x] Matches without a court listed for staff to assign one

## v0.2.2a — Invite members (done)

- [x] Invite any member of your club, or anyone you've played with (search by name or lote)
- [x] Pending invitation holds the spot until the answer or 2 hours before the match
- [x] Tap "Lugar libre" to invite; inviter can withdraw a pending invitation
- [x] Invitee sees "Juego / No puedo" on the match screen and in the inbox
- [x] Creating a match suggests members when typing a friend's name; members get an invitation instead of being added

## v0.2.2b — Notifications and photos (in review)

- [x] Notifications created by the database on: invitation, accepted/declined, match full, player left, cancelled, moved by staff, court confirmed
- [x] Bell with unread count and history (`/avisos`), pending invitations on top
- [x] Push to phones: service worker, per-device opt-in, Edge Function `send-push` via Database Webhook (see `docs/PUSH_SETUP.md`)
- [x] Google profile photo on avatars (initials as fallback)
- Later: own photo upload; email/WhatsApp notifications

## v0.3.1 — Pairs (done)

- [x] Every match has two pairs (Pareja 1 vs Pareja 2); existing matches split by arrival order
- [x] Join or invite on a chosen side; invitations hold a spot on that side
- [x] Creating a match: first friend is your partner, the rest are rivals
- [x] Creator or club staff can rearrange pairs (tap two players to swap)
- [x] "Equilibrar parejas": proposes the most even split by category (guests count with their host's category)

## v0.3.2 — Results (done)

- [x] After the match, players are asked for the result (push); any player loads the score by sets
- [x] The other pair confirms or rejects; the club confirms, corrects or settles disputes ("Resultados" tab)
- [x] Reminder at 24 h to the other pair and the club; confirmed automatically at 48 h (pg_cron, hourly)
- [x] A confirmed result marks the match as played for billing

## v0.3.3 — Ranking (done)

- [x] ELO-style level per player, starting from the category (8va = 1000 … 1ra = 1700)
- [x] Only competitive matches with a confirmed result count; first 5 matches are "provisional" (K = 40, then 20)
- [x] Guests count with their host's starting level; corrected results undo and redo their effect
- [x] Ranking page by club with category filter; my level on the profile; +/− per player on the result
- [x] Club manual matches can be competitive (pairs and result loaded by staff)

## v0.3.4 — Mis partidos (done)

- [x] Tabs "Próximos · Mis partidos" on the home screen
- [x] Summary (played, won, level) and past matches newest first, 20 at a time
- [x] Each match: pairs, score from my side, won/lost, level change, and the pending step (load or confirm the result)

## v0.3.5 — Level evolution and streak (done)

- [x] Chart of my level over my rated matches (tap a point: date, won/lost, +/−)
- [x] Weekly streak: weeks in a row with a match, last 8 weeks

## v0.3.6 — Classes (done)

- [x] PR 1: coach role (admin assigns it in Equipo); coaches publish weekly class times (private or group up to 4);
  players request a single class; the coach accepts or rejects; an accepted class blocks the court; notifications
- [x] PR 2: abonos (same class every week until ended), booked 8 weeks ahead and extended daily (pg_cron); skip one week ("No voy"); weeks without room are skipped with a notice; coach can end an abono; stopping a class time ends its abonos
- [x] PR 3: club agenda shows coach and students of each class and can suspend it (its block can't be removed by hand); billing report has a Clases section (per student, detail, own CSV)
- Payment stays outside the app; phase 4 adds paying classes (and court use, for clubs that charge per use) in the app

## v0.4 — New clubs and demo (PR 2 in review)

- [x] PR 1: join a club — invite link enters directly; search by name (listed clubs) or exact code sends a request
  the club admin or court manager approves (Ingresos tab); people without a club see "Encontrá tu club";
  switching clubs from the profile; a profile's club can only change through a link or an approval
- [x] PR 2: platform panel for Falta Uno's admins (/plataforma: every club with players and activity, create a club with its courts, copy its invite link, name or remove its admin) and demo clubs: one button loads a believable week (12 sample players, played matches with results and ranking, open matches, blocks, a class) and resets it
- Later: tournaments

## v0.3 — Tournaments

- Admin creates tournaments by category; pairs register
- Random single-elimination bracket with byes; results advance winners automatically

## v1.0 — Bookings and payments

- Court booking (own system or integration with the club's existing one)
- Payments via Mercado Pago, paid directly to the club; platform fee per booking / tournament
- Pay classes (single and abono) and court use in the app, for clubs that charge per use
- Monthly subscription for clubs (B2B) and open marketplace for public courts (B2C)

## Later

- Native apps (Capacitor) on App Store and Google Play
- Expansion: more clubs in CABA and Greater Buenos Aires, then nationwide and Latin America

## Backlog by phase

Ideas collected so far, placed where they become possible. Strategy: be the best at match-making for gated communities first; the rest follows.

| Phase | Players | Clubs | Differentiators |
| --- | --- | --- | --- |
| v0.1 (done) | Open matches by category, player profile | — | — |
| v0.2 | "Mis partidos": match history and matches played (requested by a pilot tester) | Court agenda for staff, usage reports for the club (matches, occupancy, active players) | — |
| v0.3 | Results entered by players (confirmed by the other team or staff), ranking, player stats, "Mis partidos" history | — | Tournaments and "americanos": brackets, results, standings |
| v1.0 | Real-time availability grid, split payments, court pre-booking with a confirmation deadline (2 h) and a small fee if not confirmed | Unified calendar (app + manual bookings), recurring fixed slots, cancellation rules and deposits, cash and revenue reports | WhatsApp confirmations and payment links |
| Later | Club search and map (location, court type, price), automatic notifications (reminders, freed slots, rain) | Equipment rental (balls, rackets) | Loyalty points and discounts |

## Pilot metrics

Tracked with SQL queries on Supabase (no dashboard yet): matches created, matches completed (full), weekly active players.

## Decisions log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-04 | v0.1 is match-making only, no bookings | Coexists with OpenKey; solves the "4 players must confirm in 15 minutes" pain without needing club approval |
| 2026-11-04 | React + Vite + Supabase + Vercel | Fits the founder's React base, free tier covers the pilot, Capacitor path to mobile |
| 2026-11-11 | TypeScript | Industry standard; easier onboarding for future developers |
| 2026-11-04 | Serve both clubs (B2B) and players (B2C) | Clubs bring the courts that players later book; club first, marketplace second |
| 2026-11-13 | Google sign-in only for v0.1 | Supabase built-in email only reaches team members; Google needs no email service. Email and other providers later |
| 2026-11-13 | WhatsApp numbers in a private table | Only the owner and teammates of a full match can read them, enforced by the database |
| 2026-11-13 | Players outside the category range can still join, with a warning | Keeps v0.1 simple; request/approval flow later if needed |
| 2026-11-16 | Court optional when creating a match | With OpenKey the court is booked after the four players confirm |
| 2026-11-16 | club_id on matches and profiles now | Cheap with one club; expensive to retrofit with several |
| 2026-11-16 | Pull-request workflow | Founder reviews each feature's diff and preview before merging |
| 2026-11-18 | One match per player per slot; one match per court per slot | Prevents impossible schedules; enforced in the database (unique index + function checks) |
| 2026-11-18 | No service worker for the PWA | Chrome no longer requires one to install; offline adds complexity with no pilot value |
| 2026-11-18 | Invitations option A: invite past teammates in-app, WhatsApp link by hand | Covers most of the need in ~1 week; friend network and automatic notifications later |
| 2026-11-27 | v0.2 starts with billing, not the agenda | Court manager's #1 pain; unbilled guests and lights make the app pay for itself in the club pitch |
| 2026-11-27 | create_match_v2 / update_match_v2 alongside the old functions | The live app keeps working between running the migration and merging the PR |
| 2026-11-30 | Invitations: same club or past teammates only | Keeps v0.1.3's privacy rule while letting players reach any neighbour |
| 2026-11-30 | Google photo now, own photo upload later | Free with Google sign-in; uploads need storage and moderation |
| 2026-11-30 | Invited members confirm before joining; spot held meanwhile | Nobody ends up in a match they didn't accept |
| 2026-11-30 | Notifications created by database triggers, push sent by an Edge Function webhook | Every path (app, staff, functions) notifies the same way; the client can't skip or fake them |
| 2026-11-30 | Service worker only for push, no offline cache | Avoids stale versions after each deploy |
| 2026-12-01 | Pairs: players pick a side, creator/staff can rearrange, balance button as a suggestion | Results and ranking need fixed pairs; picking a side is how players already arrange matches, auto-balance only proposes |
| 2026-12-01 | Results auto-confirm at 48 h, with a 24 h reminder to the other pair and the club | No result stays stuck (guests without the app); a wrong one can still be rejected in time |
| 2026-12-03 | Ranking: ELO-style level, only competitive matches | Fair (beating a stronger pair counts more); friendly matches stay pressure-free |
| 2026-12-07 | From Flobi: take level evolution and streak; skip chat and credits | WhatsApp already covers chat; credits are payments (phase 4) and Flobi sells them by bank transfer, by hand |
| 2026-12-07 | Next order: classes in the agenda → new clubs and demo → tournaments (before americanos) | The court manager asked for classes; a second club can't sign up without SQL yet; the barrio plays more tournaments than americanos |
| 2026-12-07 | Class booking in the app (coach publishes times, accepts each request; single class and abono), payment outside the app | The court manager asked for classes in the agenda; founder decided to bring class bookings into v1 without payments; payments stay in phase 4 |
| 2026-12-16 | Joining: link = direct entry; search by name or code = request approved by the club; clubs can hide from search | Gated communities only let neighbours in; the link is already shared by the club, so approving one by one isn't needed |
| 2026-12-17 | Demo clubs use sample player accounts nobody can sign in to | The demo needs real-looking players for ranking, classes and the per-lot report; they live only in demo clubs and are hidden from the admin picker |
