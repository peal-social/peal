---
name: app-review-video
description: >-
  Audit, rehearse, record, export, and frame-verify platform App Review
  screencasts for Peal so every requested OAuth scope is proven end-to-end
  and ready to upload. Use whenever filming or re-filming platform review
  videos (Meta Facebook/Instagram/Ads, TikTok, Pinterest, LinkedIn, Google
  Business Profile, YouTube, Snapchat) or validating new OAuth scopes on
  production or sandbox.
---

# Platform App Review Video (`app-review-video`)

Record and validate the App Review screencast(s) for a target platform so every
requested scope is proven end-to-end and ready to upload, without the owner
babysitting the setup.

## Inputs

Accept from the user prompt (infer sensible defaults when omitted):

- **Platform:** e.g. `Meta` (Facebook + Instagram + Ads), `TikTok`, `Pinterest`,
  `LinkedIn`, `Google Business Profile`, `YouTube`, `Snapchat`.
- **Environment:** `production` (`https://app.peal.social`) by default, or
  `sandbox` (`https://sandbox.peal.social`) when the platform is only enabled on
  sandbox until its audit passes.
- **Scopes:** explicit comma-separated scope list, or by default _every scope
  the target environment currently requests that is not yet approved_.

## Four rules outrank speed

1. **Never lie to a reviewer.** Every scope in the review submission must appear
   both on the platform's consent screen and visibly working in Peal (and on the
   destination platform when required). Never film a scope the running server
   does not request, and never request a scope the video does not exercise.
2. **Never leak a secret or PII.** Pull credentials only from Proton Pass
   (`pass-cli`, vault `Peal`), never print secret values (lengths only), never
   capture 2FA codes, Cloudflare Access logins, password managers, or private
   tokens on video, and delete temporary auth state files (`chmod 600`) once the
   final MP4s are approved.
3. **Never cross a human-only gate.** Never click a platform portal's final
   Submit, Publish, Go Live, or anything that spends money, and never solve a
   CAPTCHA.
4. **Never hand over a video sight-unseen.** Inspect every take frame-by-frame
   via contact sheets before calling it done.

## 1. Audit before recording a single frame

- Read `.trail/learnings/` and `.local/demo-videos/` for prior scripts, platform
  quirks, and known traps.
- Diff three sources of truth:
  1. The exact `scope` parameter in the running environment's live OAuth
     authorize URL (verify the deployed commit and feature flags such as
     `PEAL_INBOX_PLATFORMS`, `PEAL_INBOX_MESSAGES`, `PEAL_ADS`, or sandbox
     flags).
  2. The code's scope definitions under `packages/peal-server/src/Platforms`.
  3. The platform app's review draft / use cases.
     Stop and flag any mismatch (`Invalid Scopes` or unexercised permissions)
     before filming.
- Map every scope to one concrete take and one concrete on-screen moment
  (consent + Peal action + platform verification). Group related scopes into the
  fewest uncut takes the platform accepts; split only when a platform requires
  separate videos or separate flows (e.g. Facebook inbox, Instagram inbox, Meta
  Ads).

## 2. Prepare and rehearse autonomously

- **Script:** Build or update the take under `.local/demo-videos/<platform>/` on
  top of the shared Playwright kit (`1440×900`, `en-US`, visible cursor, click
  ring, gliding clicks, Playwright inspector fallback on unexpected UI drift).
- **Captions:** Bottom-centre (`bottom: 14px`), never covering headers, nav, or
  buttons. Name the exact scope identifier(s) at the consent step and at the
  moment each feature uses them. Keep wording plain and reviewer-readable.
- **Waits:** Never rely on `waitUntil: "networkidle"` on pages with live
  reads/SSE (such as `/inbox`); wait on `domcontentloaded` plus the exact target
  locator.
- **Pre-take state:**
  - Prepare test media assets (e.g. square image for Instagram, vertical video
    for TikTok, pin image for Pinterest).
  - Verify Proton Pass item access (`pass-cli item view --vault-name Peal ...`,
    printing only password length).
  - Clear stale state that would trip locators or hide the consent screen (e.g.
    mark existing unread inbox threads read, disconnect or note existing app
    grants that must be revoked so OAuth consent shows full permissions).
  - Refresh saved Peal / Cloudflare Access storage state (`chmod 600`) so the
    recorded take skips Cloudflare Access and Peal 2FA while still showing
    Peal sign-in and platform OAuth consent.
- **Headless rehearsal (`HEADLESS=1`):** Run every take headless first until the
  first human-only gate. Fix any selector, timing, copy, or routing break before
  opening a visible window. If the rehearsal exposes a real Peal UI or backend
  bug (broken channel labels after reconnect, missing platform-required
  disclosure, stuck state), stop and report it with screenshots so it can be
  fixed and deployed first rather than filming broken UI.

## 3. Run the live takes with minimal owner interruptions

- Complete all audit, script fixes, pre-take cleanup, and headless rehearsals
  before asking the owner for anything.
- Deliver one short run-sheet listing only what the owner must do right now
  (e.g. revoke existing app grant in browser if needed, sign in + approve OAuth
  consent in the Playwright window, send a comment or direct message from their
  phone when the caption says `Waiting…`).
- Record each take uncut in one continuous shot. If a step drifts, keep the take
  clean rather than leaving dead air or confused mouse movement.

## 4. Export and verify every take

- Convert raw `.webm` to reviewer-ready `.mp4`:

  ```sh
  ffmpeg -y -i <in.webm> -c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart <out.mp4>
  ```

  Verify each `.mp4` is within the platform's duration and file-size limits.

- Generate a contact sheet PNG of keyframes (every caption transition plus
  regular intervals) in `.local/demo-videos/<platform>/` and visually inspect it
  yourself. Reject and re-record if you see:
  - obscured UI or captions covering headers/controls,
  - wrong or fallback labels (e.g. `A disconnected channel`),
  - error toasts, blank panels, or stuck spinners,
  - missing consent screen or missing scope proof,
  - any leaked secret, token, password, or personal PII.
- Once verified and approved, clean up temporary session/Access state files
  (`rm`) and record any remaining test posts or account state.

## 5. Deliverable

End every run with:

1. **Scope coverage table:** `Scope | Video file | Consent timestamp | In-use timestamp | Platform proof`.
2. **Final artifacts:** `.mp4` paths (plus file size, duration, resolution) and
   embedded contact sheet image(s) so the owner can spot-check in 10 seconds.
3. **Issues & handoff:** Any UI, code, or portal issues found, and the exact
   remaining manual step for the owner to upload and click Submit.
