# Status — Luka

## Apps tab: which app uses which domain (Dec 12, uncommitted work in mobile/, koiafk's area: please review)
- New tab `by-app` in all views + `/app-detail`. Links live in `app-links.json` on the phone (capture/appLinks.ts,
  appLinkStore.ts). Confirmed = App Privacy Report pairs or "This is from..." (picker on every domain). Probable =
  4+ separate moments within 5 s of a domain owned by exactly one app, and 60%+ of that domain's moments.
- Only this phone's lookups are matched (never laptop / all devices / demo). A domain used by several apps credits
  no single app with a live lookup.
- Names/icons: itunes.apple.com lookup by bundle ID, batched, cached (capture/appInfo.ts); setting "Load app icons
  from Apple" (default on); nothing sent in demo mode. Settings > Delete app links; Reset ID deletes them too.
- README still says the report is "not saved": now its app + domain pairs are (README is shared, not changed).
- Tests: mobile 114/114 (13 new, `appLinks.test.ts`), tsc, expo export ios, screens checked in web test mode.
  iPhone over USB (Dec 12, Pro view, dark): real report imported, icons and names load, confirmed and probable counts
  show. Not checked on the iPhone: app page, Block from it, picker, Unknown page, whether the guesses are right.

## Block/Allow on the iPhone (Dec 11, measured over USB)
- Server: TTL 2 s on blocked/tracker answers (+ SOA); version row checked every 1 s; tracker answers without CNAME
  chain; tracker HTTPS/SVCB = "no records" (their target star.fallback.c10r.facebook.com let Safari skip Block).
- Measured (own copy: mycelium-dns.lukaphirtskhalava16.workers.dev, `server/wrangler.local.jsonc`, `mobile/.env`):
  block holds from the first lookup; Allow from blocked 21 s; Undo/Block does not reach an open Safari connection.
  Cause: iOS 26 serves expired answers ("expired: yes") and re-asks only every ~20 s. Not fixable by DNS.
- Tried on the iPhone (fresh tracker domains, Allow timed): 0.0.0.0 TTL 2 ~20 s (best); 0.0.0.0 TTL 0 ~20 s;
  "no records" TTL 0 or 2: 45 s+. Open Safari connection stays 60 s+ idle, so Block/Undo of an open site waits for
  Safari. App + website say: applied on the server, iPhone within ~20 s, open site keeps its connection.
- Tests: server 74/74, mobile 101/101 (Node 24), tsc. Main server (koiafk's account) NOT deployed.

## Test repo: brain plan (docs/brain-plan.md)
- B1 brain server (Nov 29): `tools/brain/server.mjs`, Node 20+, no deps. `:8787` (env PORT), GET /health
  `{ok, model}`, POST /analyze validates the snapshot (lookups required; 400 with error text), 413 over 1 MB,
  CORS any origin, returns a FIXED test reply (no rules, no LLM yet). Tests 7/7: `node --test tools/brain/`.
- B2 brain rules (Nov 29): `tools/brain/rules.mjs`, wired into POST /analyze (reply `model: "none (rules only)"`).
  Rules: top companies, new domains vs last run (same device; `out/state.json`, git-ignored, domain names only),
  night lookups 00-06, permission use at night (camera/mic = high), permission that may not fit the app name (guess,
  said so), apps with most tracker companies (report data), bad-list matches (`badlists/*.txt`, example list has
  fake domains only; high). Each finding: evidence (max 10 + "and N more"), fix steps, block action only with
  domains not already blocked. Lookups without company are classified with engine trackers.json (suffix walk).
  Night = the brain machine's local time. Summary never says "clean". Fixtures `tools/brain/fixtures/*.json`.
  Tests 17/17 (`node --test tools/brain/`), also with TZ=America/Los_Angeles. No LLM yet.
- B3 brain LLM (Nov 29): `tools/brain/llm.mjs`, wired into POST /analyze. Ollama `/api/chat` (env OLLAMA_URL,
  default 127.0.0.1:11434; env MODEL, default qwen2.5:3b), `format: json`, temperature 0. Sends only id/severity/
  title/detail; merges title/detail/summary back by id (unknown ids dropped, never adds or removes; evidence, fix,
  action untouched). LLM orders within a severity, high always first. Text that is empty, too long or says
  clean/safe/"no known signs" is rejected per field. Down, >20 s, bad JSON -> rule texts, `model: "none (rules only)"`.
  `LLM=off` = rules only. Tests 28/28 with a fake Ollama. Real run on laptop (qwen2.5-coder:7b): cold >20 s ->
  fallback; at 90 s it gave plain titles, and its "No known signs found" summary (wrong, 1 high) is now rejected.
- B3b LLM speed (Nov 29): Jetson test: qwen2.5:3b and qwen3:1.7b both timed out, model warm and 100% GPU
  (`ollama ps`), 33.7 tokens/s; qwen3 spent ~225 of 233 tokens thinking. Now: requests send `think: false` (if a
  model answers 400, retried once without it; real Ollama accepts it on qwen2.5-coder too), `keep_alive` (env
  KEEP_ALIVE, default 30m), a leaked `<think>...</think>` is stripped, warmup at server start (empty `messages` =
  load only, docs.ollama.com API), server logs `LLM ok in N ms` / `LLM skipped after N ms`.
  Tests: `node --test tools/brain/*.test.mjs` (Node 22 does not take a folder) 31/31.
- B3c short output (Nov 29, asked as "B3b"): findings sorted by severity, only the top 5 go to the LLM, the rest
  come back unchanged, reply `more: true` when there are more than 5 (also rules-only). LLM may shorten summary,
  title, detail and fix; code trims to summary 30 / title 8 / detail 20 words ("…" on a cut) and max 3 fix steps
  (bad fix -> rule fix). Ollama options `num_predict: 300, temperature: 0.2`; `done_reason: "length"` (cut off)
  -> rule texts. Tests 36/36.
  Real run on laptop (same fixture, 5 findings): qwen3:1.7b writes pretty JSON and hits 300 tokens in finding 4
  -> always falls back (twice). qwen2.5-coder:7b: 82 tokens but returned only 1 of 5. Wording problems: "Location
  misuse" (rule says "may not fit, a guess"), details drop the facts, fix steps drop exact Settings paths.
- B3d split (Nov 29): POST /analyze = rule findings unchanged + AI summary only (1 sentence, max 25 words,
  `num_predict` 80, format json, think off, keep_alive 30m), reply `ai: true|false`; `?fast=1` skips the AI. New
  POST /explain `{finding, kind:"why"|"fix"}`: AI writes for that one finding: why max 40 words; fix max 3 steps that
  must keep every "Settings > ..." path from the rule fix and add no other one, else rule fix. Text with numbers or
  domains not in the finding, or clean/safe/spying words, is rejected. Cache by id+kind (only while the finding text
  is the same; failures not cached). 6 s timeout -> rule text, `ai: false`. Tests 30/30 (fake Ollama).
  `node tools/brain/demo.mjs [url] [snapshot] [why|fix]` prints timing. Laptop, qwen3:1.7b: analyze 1.7-4.0 s
  (AI summary ok, but it mostly copied the rule summary), explain why 2.1 s (ok), cached 3 ms; explain fix timed
  out at 6 s, then the next try was rejected (path missing or over the limits), so the rule fix was shown.
  Jetson, qwen2.5:3b: analyze 1.3-1.6 s, explain why 1.1 s, cached 12 ms; explain fix rejected (~3 s). Two Jetson
  summaries said "unauthorized use of microphone ..." (accusing, wrongly accepted).
- B3e honest wording + reasons (Nov 29): banned words now also catch unauthorized, illegal, illicit, malicious,
  suspicious, secretly, "without (your) permission/consent/knowledge" (test uses both Jetson summaries). Every
  rejected AI text logs the exact reason (banned word, invented fact, missing path "...", path not in the rule,
  N steps) plus the text (300 chars), in `llm.status` too. Fix prompt input gets `mustInclude: [exact Settings
  paths]`. Tests 33/33. Laptop, qwen3:1.7b: fix for badlist-example is rejected because the model copies all 4 rule
  steps ("4 steps (max 3)"); not fixed yet.
  Jetson after B3e: summary always rejected (`banned word "unauthorized"`, rule summary shown); fix ok in 2.6 s
  but the AI lost the block note ("every app ... not one app") and the undo step.
- B3f (Nov 29): summary prompt says "say only what was seen", gives a fill-in shape from the titles and lists the
  forbidden words. Fix: rule steps starting "Tap Block" or containing "undo the block" are never sent to the AI and
  are always added word for word after the AI steps (AI steps about blocking are dropped); a finding with only
  block steps skips the AI. Tests 37/37 (one uses the Jetson fix answer). Laptop, qwen3:1.7b: summary ok
  (1.3-3.9 s) "Phone used location and microphone, which may not fit the app." (says "Phone", the rule says the
  app); fix ok 3.3 s, block note kept, but the AI added a vague step ("Check the "example" list ... verify").
  B3f+ : summary prompt "Describe only what was seen", 2 example sentences, banned words listed in the prompt
  (unauthorized, illegal, spying, malicious, hacked, stealing); one try, banned word -> rule summary. Log line
  `[AI summary accepted N of M]`. Env `AI_SUMMARY=off` = rule summary only (default on). Every rule finding has
  `mustKeep` (its Settings paths + "blocks for every app and website, not one app" / "check your apps still
  work" when it blocks); after AI fix steps each missing item is appended as "Note: …" (a lost path no longer
  rejects the AI fix; an invented path still does). Block step text now "Check your apps still work afterwards…".
  Tests 41/41. Laptop qwen3:1.7b, 3 demo runs: summary accepted 6 of 6 (so AI_SUMMARY stays on) but it just
  repeats the rule's first sentence; analyze 1.7-4.2 s, why 0.8 s, fix 3.1 s, cached 2-10 ms.
  Jetson qwen2.5:3b, 4 demo runs: summary accepted 4 of 4 (was 0 before B3f), AI_SUMMARY stays on:
  "Flashlight app may have used location and microphone, and contacted trackers." analyze 0.95-2.1 s, why 0.95 s,
  fix 2.4 s (all paths and both safety notes kept, no notes needed), cached 9-14 ms.
  Weak spots: summary says "Flashlight app" (not the id com.example.flashlight) and hedges a seen fact with "may";
  why text is vague ("might be at risk of accessing harmful content").
- B3g (Nov 29): wording. Rules: app names from mobile/src/ui/apps.ts, else last part of the bundle ID
  (com.example.flashlight -> Flashlight); evidence keeps the ID ("Flashlight (com.example.flashlight), microphone,
  2026-11-29 03:30"). Seen facts plain with time ("Flashlight used the microphone at 03:30"); "may" only in the
  odd-permission guess. Details say what the permission / company category can reveal; badlist detail names the
  domain. New `about` per finding (app, permission, company, times). LLM: prompt says facts plainly, may only for
  guesses; why must name an `about` term, no copied "may not fit"; banned: harmful (content), at risk, (privacy)
  risk/concern, threat, dangerous, compromised, misuse, hedged facts ("may have used"). Tests 45/45.
  Laptop qwen2.5-coder:7b: too slow for 6 s (all rule text in demo.mjs); with 60 s: why 10-15 s, 4 of 7 accepted,
  rest fell back for banned words / no evidence. Jetson timing: NOT run yet.
  Risk: the summary also rejects "may have used" now, so Jetson summary acceptance (4/4 in B3f) may drop.
- B4 (Nov 29): `tools/brain/README.md` (setup, run, env, install) + `tools/brain/mycelium-brain.service`
  (system unit, User=luka, ~/Mycelium-test, After/Wants ollama, Restart=on-failure, node v22.23.5 nvm path,
  MODEL/AI_SUMMARY env). Warm-up on start already in server.mjs. Install needs sudo (password) on the Jetson.
  Tests 45/45. Service install + laptop /health: NOT verified yet (waits for push + sudo).
- W1 web test mode (Nov 29): `cd mobile; npx expo start --web` works, demo mode on all screens of Simple, Detailed
  and Pro (checked in headless Chrome). Web-only files (`*.web.ts`, never in the phone bundle):
  `src/secureStore.web.ts` (localStorage, NOT secure: demo or throwaway keys only), `capture/appCheckFile.web.ts`
  (saved checks in localStorage), `ui/webAlert.web.ts` (Alert -> browser alert/confirm; menus ask one choice at a
  time). Privacy report import reads the browser File on web.
  Fix: `Refresh` now passes style/children to RefreshControl. Web (and RN Android) put the ScrollView inside the
  refreshControl element, so Home/Companies/Overview/Domains were blank there. Fix: hidden Pixel Home `/report` -> `/apps`.
  Known on web: Reanimated easing falls back to linear; one dev warning (onLayout on Fragment); no haptics.
  Hydration fix: web is pre-rendered on the server, so the sync `getItem` returns null on web and saved prefs
  load via `getItemAsync` after mount (fixes "A tree hydrated but some attributes...").
  Tests 76/76 (5 new in ui/tests/webMode.test.ts), tsc, export ios. Metro sometimes misses edits: `--clear`.
- W2 web on main's screens (Nov 29, after merge 3cbfb60): two web breakages fixed, phone unchanged.
  1) `TypeError: Appearance.default.setColorScheme is not a function` in PrefsProvider (SSR + client; react-native-web
  has no setColorScheme) -> `Appearance.setColorScheme?.(...)` in `ui/prefs.tsx`. 2) Home/Companies blank again (the
  merge dropped the W1 Refresh fix) -> `Refresh` forwards style/children again (`ui/common.tsx`). Checked in headless
  Chrome: all tabs + setup/apps/blocklist/app-check, Plex font, no errors. Tests 88/88, tsc, export ios.
- I2 Jetson brain on main's screens (Nov 29): re-wired the I1 parts that the merge left unused. Settings > Advanced
  "Jetson brain" address card (saved, `brainUrl`), BrainCard above the notice on Simple/Detailed Home and Pro Overview
  ("Analyze with Jetson", summary, finding cards with Why/How to fix/Block, "Asking the Jetson…"). BrainCard now uses
  the themed Text (Appearance font). Existing cards unchanged. Pixel (hidden) not wired. Verified from the laptop via
  the app's brain.ts on demo data: /analyze 1.8 s (AI summary, 4 findings), /explain why 1.2 s (AI), fix from rules;
  unreachable address -> "Could not reach the Jetson at …". Headless Chrome: save address, Analyze, Why, no errors.
  Tests 88/88, tsc, export ios. Not tested on the iPhone.
- A1 brain POST /ask (Nov 29): `{question, snapshot}` -> `{answer, ai, model, llm}`. Answer <= 60 words only from a
  small facts object built from the snapshot (+ rule finding titles); not in data -> "I can't see that in your data.";
  banned/accusing/hedged words and invented numbers/domains rejected (same checks as /analyze); Ollama json,
  num_predict 120, keep_alive 30m, 8 s timeout or down -> "The Jetson is busy, try again.". Jetson: 0.8-1.8 s.
- A2 Ask in the app (Nov 29): `askBrain()` in `mobile/src/ui/brain.ts` sends the snapshot with each lookup/access
  `hour` (phone local HH:MM). Brain: facts get times + a night timeline (00:00-06:00); an answer may only use times
  that are in the facts (exact HH:MM), no dates; night/block questions get only their facts. Block questions and
  "nothing at night" are answered by rules (exact, ai:false). BrainCard (Simple/Detailed/Pro Home, Soft design):
  "Ask about your data" box + 3 chips, answer bubble, "Asking the Jetson…", AI label / "Standard reply", demo label,
  clear unreachable text. Tests brain 54/54, app 42/42, tsc, export ios. Live via laptop brain + Jetson model:
  night 2.8 s, top app 2.0 s, block 0 s. Known: the 3b model can still miscount night lookups. Not tested on iPhone.
- A3 grounded /ask (Nov 29): new `tools/brain/ask.mjs`. Code builds a fact sheet of plain sentences (totals, per
  company, top domains, per app, night lookups 00-06 with phone times, permission use with times; lookups and
  permission use always separate sentences). The 3 chips get fixed answers from it (instant, "From your data").
  Typed questions: only the sentences go to the AI ("do not compute"); each number in its answer must appear in a
  fact sentence with the same unit words ("2 company lookups" != "2 tracker lookups"), times exact, no lookup counts
  next to a permission word; else (or when the AI gives up but sentences match) the best-matching sentences are
  returned. LLM off: chips + sentences still work. App: BrainCard label "From your data" (brain.ts untouched, S4).
  Tests brain 58/58 (night-count and lookups-vs-permissions cases), app 44/44. Live via laptop brain + Jetson model:
  chips 3-48 ms, typed 0.7-1.5 s.
  Jetson (026ba8f): night chip 97 ms, top app 17 ms, block 11 ms, typed microphone 0.9 s.
- A3b honest summary (Nov 29): /analyze summary states counts/facts only ("Flashlight contacted 3 tracker
  companies"). Guard (all AI text): tracks/tracked/tracking banned ("tracker" fine); summary also rejects vague
  frequency words (frequently, often…) and any count whose unit words differ from the rule summary/titles
  ("6 tracker lookups" vs "6 lookups") -> rule summary. Live: 2 of 4 AI summaries accepted, both fact-only.
  Tests brain 59/59, app 46/46, tsc.

## Done
- Task 1: `tools/dns-probe` (Node, no deps). Polls NextDNS logs, matches trackers.json like Trackers.kt,
  compares default vs `raw=1`, optional `--watch` and `--save` (only into git-ignored `out/`). Never prints the key.
- Route A confirmed on a real iPhone: NextDNS profile from apple.nextdns.io, all lookups arrive as
  DNS-over-HTTPS with the device name set. Trackers from our list show up.
- Task 2: real `fetchContacts` and `summarize` in mobile/src/capture (contract unchanged).
  - `fetchContacts(config, since = '-24h')`: NextDNS default mode, newest first, up to 10 pages x 1000.
    Classifies with `capture/trackers.json` (copy of the engine list; a test fails if they drift).
    Errors are plain-language `Error`s and never contain the key (show `e.message` to the user).
  - `summarize(contacts)`: groups tracker contacts by company; category = most frequent; sorted by hits, then name.
    `summarize(mockContacts)` equals `mockSummary` exactly.
  - Checked live through the app code against the real profile, counts match the probe.
- Task 4: real `importPrivacyReport(text)` (capture/privacyReport.ts).
  - Uses `networkActivity` rows (domain, bundleID, hits, timeStamp); skips `access` rows and bad lines.
  - One Contact per hit, `app` = bundle ID (e.g. `com.example.app`, not a display name), timestamps in UTC, newest first.
  - Throws "This file does not look like an App Privacy Report (.ndjson)." for other files (show `e.message`).
  - Verified on a real report kept outside the repo (counts only): 332 rows -> 612 contacts, 25 apps, 6 ms.
  - Fake fixture: mobile/src/capture/fixtures/privacy-report.ndjson.
- Fixed for koiafk: trackers.json sync test compares parsed JSON, so CRLF checkouts on Windows pass.

- UI (since the role swap): source-aware text, no false "NextDNS" claims.
  - `useSource()` in ui/live.tsx ('demo' | 'mycelium' | 'nextdns' | null); `noticeFor(src)`, `sourceTitle(src)` in ui/data.ts.
    `NEXTDNS_NOTICE` removed; every notice uses `captureNotice(src)`.
  - Settings: the saved key is reused only NextDNS -> NextDNS, so a typed NextDNS ID never gets the Mycelium secret.
    Mycelium config shows "Mycelium server · In use · ID …" + remove; NextDNS fields start empty then.
    Section "Live capture"; remove alert text per source.
  - common.tsx (setup/empty/loading/live line), LiveScreen, ReportScreen, overviews A/B/C, setup title.

- Real iPhone test, Sat 28 Nov 2026 (Expo Go):
  - Live worked with the Mycelium server.
  - App Privacy Report import worked: 29 apps, 11 contacted trackers, 6 companies, 1174 lookups.
    Closes the earlier "real report import failed" note.
- App names: `host.exp.Exponent` shows as "Expo Go" and stays in the results.

- Step 1 (3-design plan): CLAUDE.md UI rule replaced (approved). Switcher: Native (default), Soft and Pixel
  listed as "Coming next" (not selectable yet). B/C hidden, code kept. Saved report/console -> Native.
  Native fixes: one gear button (SF Symbol `gearshape`, text fallback on Android) instead of the "Settings" text;
  large "Overview" title restored by keeping one ScrollView in the Overview route for all states
  (loading -> ready used to swap ScrollViews, which drops the iOS large title).

- Step 2 ("needs blocking", shared): `ui/blockingView.ts` (pure, tested), `ui/blocking.tsx`
  (`BlockingProvider` + `useBlocking()`: counts, companies, per-domain status needs/blocked/yours/pending,
  `block(domain)`, `undo(domain)`). Native draws it: Overview "Needs blocking" section (count, red badge, top 3
  companies), Company detail per-domain status + Block (confirm sheet) / Undo. Capture cannot block yet, so the
  UI says so per source and blocks nothing. `good` (green) colour token added to all themes.

- Step 3 (Soft building blocks, not selectable yet): `theme/soft.ts` (light/dark tokens, hero, shadow, radii),
  `ui/soft/`: `motion.tsx` (staggered entrance, press scale, list layout, grow, CountUp on the UI thread; all off
  with Reduce Motion), `Card`, `HeroCard` (dark, thin vertical-line chart), `parts.tsx` (Pill, IconButton,
  StatTile, SectionHeader, ListCard, ListRow), `DotMatrix` (static halftone, max 300 dots).
  Temporary route `app/soft-preview.tsx` (light + dark side by side, fake numbers), reached from Settings in dev
  builds only (`__DEV__`). Remove before release.

- Step 4 (Soft Overview): `ui/soft/Overview.tsx` — one ScrollView for all states (large title = greeting),
  status line (demo pill / live source, updated time, failed refresh), hero (tracker lookups of total, 24 h chart,
  needs-blocking pill), tiles (companies, blocked, need blocking), Needs blocking card (step 2 hook), company list
  with open/blocked pills, notice. Soft loading/setup/empty/error cards with dot-matrix decoration. Soft is now
  selectable ("Overview only so far"); other Soft screens still use the shared/Native layouts with Soft colours.
  Helpers `trackerHours`, `greeting` (ui/data.ts, tested), `notReadyCopy` exported from common.tsx, `SoftButton`.

- Restructure (UI only): bottom tabs Home, Live, Apps, Settings (`app/(tabs)/`, `expo-router/js-tabs`).
  Soft is the default and main design (floating dark pill tab bar with labels; titles inside the screens, no top gap);
  Native is the fallback (system tab bar + headers, old screens); Pixel paused (hidden); B/C code kept, hidden.
  - Home: device + status pill (Monitoring on / Demo data / Not set up / Not reachable), "Start monitoring" only when
    not set up or in demo, hero (tracker lookups, of N lookups · N companies, 24 h chart only with real data),
    one company list, pull to refresh, notice.
  - Live: starts on focus, pauses on leave, keeps list and counts, catches up on return (`resume()` in liveFeed).
  - Apps: App Privacy Report import + per-app results (Soft).
  - Settings: Devices (`listDevices`, shown device ticked) + Start monitoring, Design, Demo mode, Advanced: NextDNS.
  - Company detail in Soft (hero, about, domains, apps). Blocking UI hidden until capture can block.
  - Shared: `ui/device.ts` (`useShownDevice`: "This phone", device name, "NextDNS profile", "Demo data"),
    `ui/nextdnsForm.ts`. Words: This phone, lookups, tracker lookups, companies, monitoring, Home.
  - Soft preview route removed. CLAUDE.md UI rule updated (approved).

- iPhone fixes after the restructure:
  - Numbers are plain Text now (CountUp removed: its animated TextInput did not update, e.g. Live tiles showed 0).
  - Live tiles shorter; number and first label line align across tiles when one label wraps.
  - Tab bar no longer covers content: the tab navigator gives screens a bottom inset of 0, so the tabs layout now
    passes the real bottom space (bar + gap + 32 pt) to every Soft tab screen (`TabBarSpaceContext`).

- Blocking wired (koiafk's capture API): `blockApiFor` in ui/blocking.tsx uses `canBlock`, `fetchBlocked`,
  `blockDomain`, `unblockDomain` for the Mycelium server and NextDNS; demo never blocks.
  Soft Company detail: per-domain rows, red icon + red "Block" (confirm sheet), green "Blocked" + Undo,
  "Blocked by DNS" for the service's own blocks, spinner while sending, error text, cache note after a block.
  Header says "Domains · N not blocked". Home's "N not blocked" pills now show (live sources only).
  Native uses the same hook (Overview section + Company Block/Undo). No expo-haptics (not installed).

- Soft polish (step 6), code review only (no device test yet):
  - Largest text sizes (AX1+, `useLargeText`): list rows stack the right side (pills, Block/Undo, switches) under the
    text and drop the icon, titles wrap; Live tiles and lookup rows stack; section titles can wrap.
  - VoiceOver: plain rows read as one item (title, subtitle) with controls still reachable; pressable rows include
    their pill ("3 not blocked"); hero and stat tiles read as one sentence; Block/Undo name the domain; spinner says
    "Updating <domain>"; chosen design and shown device are "selected"; Live rows and Apps steps read as one item.
  - Dark mode: Block button text uses dark text on the light red (white was low contrast).
  - Speed with many lookups: 24 h chart series memoized (Home, Company); Data, Blocking and Theme context values
    memoized, so a block or refresh no longer re-renders every screen. Live keeps 200 rows and draws 50.
  - Reduce Motion: already covered (entrance, list layout, press scale, chart growth); nothing changed.

- Pixel foundation (step 7), still hidden from the design switcher (Pixel stays paused in CLAUDE.md):
  - `docs/design/pixel_assets.py` copies only what Pixel needs from the Android assets into `mobile/assets/pixel/`
    (sky, room, terrain, glass, 8 decor, 3 snoops = parasites, 8 creatures x 2 sizes, recoloured; Pixelify Sans + OFL
    licence; 668 KB). Every PNG at 1x/@2x/@3x with nearest-neighbour, because RN cannot scale crisply: the scene draws
    1 art pixel = 1 pt (320 x 600 pt). Also writes `ui/pixel/atlas.ts` (sizes, slots) and `sources.ts` (requires).
  - `ui/pixel/`: `Sprite` (one frame of a strip, whole-point positions), `font.ts` (`usePixelFont`, expo-font),
    `scene.ts` (pure, tested: This phone island for live data with up to 6 parasites; one island per app from an
    imported report, up to 3 each; slots spaced so creatures do not overlap; extra apps counted), `Scene.tsx` (still),
    `Preview.tsx` + route `/pixel-preview`, opened from Settings > Design > "Pixel preview" in dev only (`__DEV__`).
  - Step 8 (alive): one UI-thread clock (`ui/pixel/motion.ts`, `useFrameCallback`, 12 fps steps, 48 s seamless loop,
    stops off-screen and with Reduce Motion). Creatures play their frames and bob 1 px with their parasites;
    parasites orbit (whole pixels); decor animates. The terrain islands are one background image, so they stay put.
    Pan + pinch (1-3x, snaps to whole steps on release) + double-tap zoom (RNGH `Gesture`, already installed).
    Parasites that need blocking get a red "!" and blocked ones fade away (shared `useBlocking`, live sources only).
    Tap a parasite (or its chip in the list) -> pixel company card: category, needs-blocking line, domains with
    Block (confirm sheet) / Undo, cache note, Details -> company screen. Report-only companies say there is
    nothing to block.
  - Step 9: Pixel is a real, selectable design (CLAUDE.md UI rule updated, approved). Pixelify Sans loads at the root
    (`fonts.display`, system font until loaded). `theme/pixel.ts` (parchment light / plum dark, borders, shadows),
    `ui/pixel/kit.tsx` (PixScreen, PixPanel, PixButton, PixPill, PixList/PixRow, PixTile, PixSection).
    Home = island scene + list of islands/parasites; Live, Apps, Settings = same data as Soft in pixel skin;
    docked pixel tab bar; native headers use the pixel font; Company detail uses the Native layout in pixel colours.
    `ui/DesignPicker.tsx`: one mini preview per design (Soft, Native, Pixel), used in all three Settings.
    Dev-only preview route removed.

- Step 10 final pass (no new features): tsc, 42 UI/capture tests, 6 probe tests, expo export iOS + Android,
  `expo install --check` all pass; no console.log/TODO/keys in mobile/src. Server tests not run (no server
  node_modules here; koiafk's). Demo script + second-iPhone checklist: docs/design/DEMO.md.

- Fixes before publish (koiafk's notes):
  - Mycelium server: after Block + Undo a domain showed "Blocked by DNS" with no Block button (its latest lookup was
    still blocked). `blockingView(..., dnsBlocks)`: false for the Mycelium source, so only your own list counts there;
    NextDNS and demo keep "Blocked by DNS". Test added (43 tests).
  - nextdnsForm.ts remove text for the Mycelium config uses koiafk's wording (ID stays in Setup, Reset ID deletes it).

- Native hidden from the design switcher (approved; CLAUDE.md UI rule + Step workflow added). Code kept; a saved
  Native choice opens Soft. Designs: Soft (default) and Pixel.

- CLAUDE.md: blocking line updated (shows for Mycelium server / NextDNS, never demo); Claude now runs the pull and
  npm install itself (no git command that reaches GitHub).

- S1: Native, Report (B) and Console (C) deleted (ui/native, ui/report, ui/console, LiveScreen, ReportScreen,
  Settings). DesignId = 'soft' | 'pixel'; any other saved design is reset to Soft on start (prefs). confirmBlock moved
  to ui/blocking.tsx. Company detail uses the Soft layout in both designs. Tabs: Soft or Pixel bar only.
  CLAUDE.md: Native and B/C lines removed.

- S2 Soft iOS metrics: cards, lists and tiles radius 12; row icons and inputs 10; buttons, pills, tab bar capsules;
  borderCurve 'continuous' on all of them. Type 34 (titles) / 17 (body, rows, headings, buttons) / 13 (secondary,
  pills). Kept: hero number 48, tile number 24, tab labels 11.

- S3 Soft: separators start at the row text (64 with icon, 16 without, Live 49). SF Symbols on buttons (play, pause,
  retry, add file, sample, clear, plus), Live rows (shield / globe), device line, demo row, Apps steps (n.circle.fill),
  chevron.forward. Tab bar: floating capsule, Liquid Glass on iOS 26 (expo-glass-effect, already installed; solid
  surface + hairline otherwise), 22 pt symbol over 10 pt label, accent when chosen. CLAUDE.md UI rule updated.

- S4 Soft hero card: white with dark text, soft shadow and accent bars (current hour = full accent, others accent
  32%) in light mode; dark card only in dark mode (`heroCard` tokens in theme/soft.ts). Buttons keep the dark ink. CLAUDE.md updated.

- S5 Soft light-mode check: the last dark parts were the primary buttons (Start monitoring, Try again, Choose
  report file, Setup buttons) -> accent fill with white text (both modes), and the tab bar in the Soft design preview
  card -> light. Everything else in light mode is already light. Unused: IconButton variant 'dark'.

- Appearance setting (S6, Soft + Pixel Settings): System (default) / Light / Dark, saved in secure store (`appearance`),
  applied with `Appearance.setColorScheme` so switches, alerts and the status bar follow too.

- iPhone fixes (Nov 28, Soft + Pixel):
  - Home was stale (0 tracker lookups while Live showed 6): `reloadIfStale` in DataProvider reloads quietly (old data
    stays, no spinner) when Home gains focus and when the app returns to the foreground, at most once per 30 s
    (`shouldReload` in ui/data.ts, tested). No timer polling; demo unchanged.
  - Live rows: green "Blocked" pill when a lookup's status is blocked.
  - Settings > Devices: tapping a device shows its lookups (`useViewDevice` in ui/device.ts: deviceConfig, saveConfig,
    demo off, go Home; the shown device just goes Home). New "Manage devices" row opens Setup.
  - Block texts (confirm sheet + note): new connections in about 30 seconds; a connected app may need closing and reopening.

- Loading screen: `ui/BootScreen.tsx` replaces the blank white screen while settings load: Soft (icon, name, spinner)
  or Pixel (creature, pixel font) in the saved design and light/dark. prefs reads design + appearance synchronously
  (`SecureStore.getItem`) so the first frame is right; Pixel waits for its font. Root background follows the theme
  (expo-system-ui). app.json splash: Soft off-white, dark #0b0b0d (native builds only; Expo Go shows its own icon screen).
  The "JavaScript" bar is Expo's dev bundling banner: not in published updates (or use `npx expo start --no-dev --minify`).
- Pixel P4 (pets placed like Android `placePets`/`drawPet`): `ui/pixel/scene.ts` uses the layout slots as-is (feet on
  surfaces), This phone on slot 0, apps (max 16, sorted by id) at crc32(app) % min(slots, n+1), next free slot when
  taken or overlapping (visible body sizes s2 24x31, s4 45x37). Stage s4 for 2+ companies, else s2. Max 3 parasites
  drawn at Android offsets, unblocked only (blocked ones leave; lists keep all companies). Creatures no longer bob;
  parasites wobble +-1.5 px sideways. No overlap means at most ~8 small / ~6 large app creatures; rest = "+N more apps".
  Test list: docs/pixel-test.md P4.
- Pixel P4b: Home top bar "i" button toggles the source line ("Live from … updated …") and the notice of who
  receives lookups. Demo label and refresh errors stay always visible.
- Pixel P5: parasites orbit their creature (`orbitOf`/`orbitPoint` in ui/pixel/scene.ts: ellipse just outside the
  visible body, 9 s lap, evenly spaced, whole art px) with a faint 1 px tether to the body; needs blocking = red tether + red "!".
  Replaces the fixed Android spots + wobble. Test list: docs/pixel-test.md P5.

## NextDNS API findings
- Log entry fields: timestamp, domain, root, encrypted, protocol, clientIp, client, device{id,name,model},
  status, reasons[], tracker. No query type in default mode.
- `raw=1` roughly doubles entries (A + AAAA + HTTPS + PTR for the same names) but adds almost no new domains.
  Use the default mode in the app.
- NextDNS `tracker` is a company/service label (also CDNs, Apple, etc.), NOT a tracker flag. Use our trackers.json.
- `limit` 10..1000, paginate with `meta.pagination.cursor`; `from` accepts ISO or `-1h`.

## In progress
- 3 designs: steps 1-3 done (switcher, Native fixes, needs-blocking + Native UI, Soft building blocks, Soft Overview).
- Done: koiafk's device requests (device shown on Home/Live/Settings, Live starts by itself, setup title). Next: steps from Luka (shared blocking, Soft, Pixel).

## Blocked / needs koiafk
- Blocking: done, wired. Thanks.
- CLAUDE.md (shared, ask): "Blocking UI stays hidden until capture can block" is now outdated.
- SetupScreen.tsx (yours): please rename the "Overview" button to "Home" and use "This phone" / "monitoring"
  wording. Check `router.dismissTo('/')` still lands on Home now that `/` is inside the `(tabs)` group.
- Nothing else new. Storage keys in ui/prefs.tsx stay `nextdnsProfileId` / `nextdnsApiKey` (renaming loses saved logins).

## How to test
- Pixel: Settings > Design > tap the Pixel preview card. All four tabs change; switch back via the Soft card. Demo on: "This phone" island with 6
  parasites, demo label. Apps tab > Try sample report, reopen: 4 app islands. Pixels crisp, no blur; Pixelify font.
  Re-generate assets: `python3 docs/design/pixel_assets.py` (needs Pillow).
  Step 8: creatures blink/bob, parasites circle. Pinch, drag, double-tap; releasing snaps to 1x/2x/3x. Live source:
  red "!" parasites; tap one > Block > confirm -> it fades away; Undo brings it back. Reduce Motion on: scene still,
  zoom without animation, card without fade.
- Soft polish: iPhone Settings > Accessibility > Display & Text Size > Larger Text, max slider: Home, Live, Apps,
  Settings, Company stay readable, nothing cut off. VoiceOver on: swipe through Home and a Company; Block reads
  "Block <domain>". Reduce Motion on: no slide-ins or press scaling. Dark mode: all four tabs + Company.
  Live source with a busy phone (1,000+ lookups): scroll Home and a Company, block/undo, no stutter.
  Settings > Design: Soft -> Native -> Soft on each tab; no Soft tab bar or headers left over.
- Blocking (iPhone, live source, Soft): Home > company with "N not blocked" > Block on a domain > confirm >
  spinner, then green "Blocked" + Undo + cache note. Leave and reopen: still Blocked (list is fetched).
  Open a site that uses it: within ~1 min new lookups show as blocked. Undo -> red Block again.
  Demo on: no Block buttons, nothing blocked. Settings > Design > Native: same in Native.
- UI logic tests: `cd mobile; node --import ./src/capture/tests/register.mjs --test "src/ui/tests/*.test.ts"`.
- Source texts: Settings > Demo mode off.
  - Mycelium config: Overview "Live from the Mycelium server … The Mycelium server receives these lookups.",
    the bottom notice mentions Cloudflare and 24 hours, Live says "Checks the Mycelium server every 5 seconds".
  - NextDNS config: the same places say NextDNS. No config: "Set up live capture".
  - Key fix: with Mycelium saved, Settings NextDNS fields are empty; typing a NextDNS ID alone keeps Save grey.
- Root `.env`: `NEXTDNS_PROFILE_ID=...`, `NEXTDNS_API_KEY=...` (never commit).
- `node --test tools/dns-probe/` — matcher tests, fake domains only.
- `cd mobile; node --import ./src/capture/tests/register.mjs --test src/capture/tests/` — capture tests
  (Node 22.18+ for TS; no install needed; fake fetch and fake fixture, no network).
- Privacy report: iPhone Settings > Privacy & Security > App Privacy Report > Save App Activity; keep it outside the repo.
- `node tools/dns-probe/probe.mjs --since -1h` — summary; `--watch` live; `--save` dumps to ignored `tools/dns-probe/out/`.
- I1 app <-> brain (Nov 29): `mobile/src/ui/brain.ts` (snapshot from the shown contacts, newest 3000 lookups; apps only
  from report contacts; `access: []` (no permission data in the app yet); `blocked` = own list, never in demo; /analyze
  and /explain with 20 s timeout and clear errors: unreachable / no answer / brain error text / not JSON). Address saved
  with the secure store (web: localStorage fallback), "192.168.55.1:8787" -> "http://192.168.55.1:8787".
  Settings: "Jetson brain" card (address + Save). Home (Simple, Detailed, Pro): `soft/BrainCard.tsx` "Analyze" ->
  summary, "Written by the local AI on your Jetson" or "Standard summary", 3 finding cards (severity pill, title,
  "Why it matters" / "How to fix" -> /explain, spinner "Asking the Jetson…", tap again to collapse, ai:false ->
  "Standard explanation"), Block (confirm, `useBlocking().block`) only for live sources that can block, "Show all (N)".
  Tests: `src/ui/tests/brain.test.ts` 6/6 (real brain server, LLM off); all app tests 82/82; brain 45/45; tsc; export ios.
  Laptop -> Jetson (qwen2.5:3b, demo data): analyze 2.3 s ai:true, 4 findings; why 1.4 s ai:true; fix 8 ms ai:false
  (top-companies has only block steps, so the rule text is used; demo shows "Block is not available here").
  Not tested: real iPhone (iOS asks for Local Network access on first Analyze), web page in a browser.

## S3 devices (Nov 29)
- D1: second device ID gets its own lookups: YES (real Worker code + SQLite locally, curl DoH to /dns-query/<laptop id>;
  /logs showed each domain only under its own ID). Live server not touched.
- D2: Settings › Devices "Add laptop" → DoH link + Copy + Chrome/Edge/Brave/Firefox steps, Mac profile page.
  Home (Simple/Detailed/Pro): [iPhone | Laptop] switch when a laptop exists + "All devices timeline" (rows tagged).
  Files: mobile/src/ui/DeviceSwitch.tsx (new), capture/devices.ts, ui/device.ts, soft/Settings.tsx, 3 Home files,
  capture/tests/devices.test.ts. tsc + export ios/web OK, unit tests 92/92.
- D3 (S3): Home switch is now [iPhone | Laptop | All devices], also in demo (new demo laptop data in
  ui/deviceSelection.ts, mocks.ts untouched). All devices = both devices merged on Home, timeline rows tagged;
  blocking is off in All devices (one block list cannot cover both). `currentDevice()` (ui/deviceSelection.ts) gives
  the selected device {view, id, name} for the Jetson card; S4 changes one line in brain.ts. Laptop card shows a
  made-up check name (laptop-check-xxxx.example.com) to prove Chrome lookups land under the laptop ID.
  tsc + export ios/web OK, unit tests 96/96. Not tested on a real laptop/phone yet.
