# Mycelium: 3-minute demo

Shown in the **Simple** view (the default). The same data and controls are in Detailed and Pro
(Settings > Appearance).

## Prep (30 min ahead)
- **Right DNS profile:** Settings > General > VPN & Device Management > DNS: the app's "Mycelium DNS · xxxx" is
  chosen. In the app: Settings > Monitoring, recovery key, add a device: "This phone" shows **On** (not "Not in use").
- **Blocking on:** Home's card says **On · Block known trackers** (if it offers Turn on, tap it).
- **Segment not allowed:** open Segment on Home (if it is listed) > Show details: `api.segment.io` must say
  Blocked with **Allow**, not Allowed. If it says Allowed, tap Undo.
- **Safari closed** (swipe it away) and **Segment untouched for 3 minutes**, so the phone has no saved answer and no
  open connection to it.
- **App Privacy Report in Files:** Settings > Privacy & Security > App Privacy Report > Save App Activity.
- **Personal Hotspot off** (devices on it show up in Activity and App check), laptop not tethered to the iPhone.
- App open in Expo Go, demo data off (Settings > Demo mode off), Home shows real numbers. Do not install live on stage.
- Laptop: website open, URL on a slide or as a QR code: https://mycelium-dns.mycelium-server.workers.dev
- Cloudflare dashboard > Workers & Pages > mycelium-dns > Metrics: requests used today (limit 100,000, resets 04:00
  Tbilisi). Above ~70,000: keep judges off the website and say why.
- Record a 60 s screen recording of Home, Activity and the Segment block working (backup).

## Script (3:00)
**0:00 Problem (20 s).** "Your phone contacts tracking companies every hour, from apps you trust. You can't see it.
On iPhone a tracker-watching VPN app needs a paid developer account. Mycelium does it on any iPhone, free."

**0:20 Home (30 s).** Read the big number off the screen: "N tracker lookups today, X% of everything this phone
looked up, to K companies." Point at the 24-hour chart and "Who they went to". "Real data from this phone, last
24 hours."

**0:50 App check (25 s).** Activity > Check one app > type an app name > Start, use the app for a few seconds,
back > Stop. "These tracking companies were looked up while I used it. DNS can't say which app made a lookup, so
this is a time window, not proof; other apps and hotspot devices can be mixed in."

**1:15 Blocking (50 s).** Safari: open `api.segment.io`. It fails ("address is invalid" or similar): "Block known
trackers refused Segment's tracker on its very first lookup." Back to Mycelium, pull down on Home: Segment shows
up (tap Show all companies if it is not in the first five); tap it > Show details: Blocked, "Confirmed: 1 lookup refused". Tap **Allow**. "Now I let it through. The server applies it
at once; the iPhone picks it up within about 20 seconds." Wait about 20 s, reload in Safari: it now reaches Segment (an error page or a blank page from Segment is normal: it is an API,
not a website). Tap **Undo** to refuse it again.

**2:05 Which apps (30 s).** Activity > Which apps use trackers > Choose report file > the saved report. "Live data
can't name the app; Apple's own App Privacy Report can. We read it on the phone and don't save it. It only leaves
the phone if you set a Jetson address and tap Analyze or Ask; then it goes to that Jetson."

**2:35 Close (25 s).** "Mycelium sees domain names only, never page contents or messages. Our server and
Cloudflare see every domain; the server deletes lookups after 24 hours. Remove the profile in Settings any time
and it stops at once."

## Backup plan
| What fails | What you see | Do this |
|---|---|---|
| Venue Wi-Fi | Spinners, "Could not reach…" | Turn Wi-Fi off, use cellular. Nothing else changes. |
| No internet at all | Same | Settings > Demo mode on (labelled "Demo data"), Activity > Which apps use trackers with the saved report (works offline), then the recording. |
| Our server down or daily limit used up (Error 1027) | "Not reachable"; **Safari and apps on the phone stop loading** | Settings > General > VPN & Device Management > Mycelium DNS > Remove Profile: the phone works again at once. Show demo mode + recording, explain the free-plan limit honestly. |
| `api.segment.io` loads before Allow | Page opens | Block known trackers is off or Segment is allowed (prep). Say so, show Home's card, turn it on, try another tracker domain later. |
| Still fails after Allow + 20 s | Error page | Wait 10 s more, reload; Safari may keep its own address memory. Say "DNS is not instant" and move on. |
| Expo Go cannot load the app | Error in Expo Go | Laptop: `cd mobile; npx expo start --tunnel`, scan the QR. Or show only the website. |
| Activity shows nothing new | Empty list | Settings > General > VPN & Device Management > DNS: the app's "Mycelium DNS · xxxx" must be chosen. |

## Likely questions, honest answers
- **Can you see my messages or pages?** No. Only domain names (like `graph.facebook.com`), never contents.
- **Who sees my lookups?** Our server and Cloudflare see every domain. The server stores time, domain and whether it
  was blocked for 24 hours (deleted by an hourly clean-up), under a random ID, without your IP address. Cloudflare
  sees your IP when the phone connects, like any website host.
- **What does the Jetson get?** Only when you tap Analyze or Ask: the lookups shown on Home, the device name, your
  block list and, if imported, the report's apps, domains and permission uses, over plain HTTP (not encrypted, no
  login), so others on that network could read it. The model runs on the Jetson and only writes text; the rules
  find everything. Not tried from a real iPhone yet.
- **Which app made a lookup?** Not for live data: DNS doesn't carry that. App check is a time window, not proof.
  Only the App Privacy Report import names apps.
- **How do you decide what is a tracker?** A list of 187 tracker domains from 103 companies, from our Android app,
  matched by domain and parent domains. It is small: unknown trackers count as normal lookups.
- **Does blocking work?** Yes, tested on an iPhone (Nov 29): Block known trackers refused a tracker on its first
  lookup; manual Block, Allow and Undo worked. It is not instant (the phone keeps answers up to about 15 s), apps
  that are already connected can keep their connection until it closes, trackers hidden behind another name
  (CNAME) are not caught, and it only covers the domains on our list: it never blocks all tracking.
- **How many users can it handle?** On the free plan about 12-20 phones in daily use (estimate: 100,000 requests a
  day; an iPhone makes roughly 5-8k lookups a day). When the requests run out, DNS stops for everyone until
  00:00 UTC, so it's a demo, not a service yet. Paid Workers is $5/month for 10M requests.
- **What if your server goes down?** Phones with the profile can't look up names until it's back or the profile is
  removed (removal is instant). Upstream resolver problems give a quick DNS failure (max 5 s) instead of hanging.
- **Why not a VPN app on iPhone?** A Network Extension can't be signed with a free Apple ID. The DNS profile is the
  free, system-wide option. Apple marks manual install of this profile type as deprecated in iOS 27 (it still
  installs today); the long-term route is a signed app.
- **NextDNS / AdGuard already exist.** They are DNS filters with big lists. Mycelium explains who your phone talks
  to in plain language, per company, and per app from Apple's report. NextDNS is in the app as a fallback.
- **Android?** The Android app (built before the event) is a per-app local VPN. The new app uses NextDNS on Android,
  because Android's Private DNS needs DNS-over-TLS, which Cloudflare Workers can't serve.

## Business model (ideas, not validated)
- Free: website and app, 24 hours of history. Optional paid plan (~$2/month): longer history, weekly report, more
  devices, curated block lists. Cost per phone is about $0.20/month (estimate at Cloudflare list prices).
- Families: one view of the family's devices, each with its own profile (the device list already exists).
- Never: selling or sharing lookup data. That would break the product's promise.
