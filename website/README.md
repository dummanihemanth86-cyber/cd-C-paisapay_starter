# PaisaPay Download Website

Static, download-only website for the approved PaisaPay User Production APK. It does not add registration, login, OTP, API calls, or account sessions.

## Current release

- Package: `com.paisapay.app`
- Version: 1.1.41, versionCode 52
- Size: about 103 MB
- SHA-256: `ADB14ACAFBC55F4E43D3817290540AD482CDC6678839863999878FC5977AE621`

The page links directly to the approved GitHub release asset. The APK is publicly downloadable; no website account is required.

The Admin Staging GitHub Pages workflow publishes this static page at `/download/` while keeping the Admin web app at the Pages root. Publishing requires a successful workflow run; local changes alone do not make the page live.

The 7% commission card is intentionally omitted: checked backend source defines 0.4% direct and 0.1% indirect referral defaults and reports payout funding as unconfigured. The live offer state was not verified. A female ambassador image was not added because the image-generation tool is unavailable in this session; the existing PaisaPay logo remains in use.

## Design and checks

The page uses a white, black, and muted-gold palette, responsive download controls, subtle CSS motion, reduced-motion support, and a mobile-only sticky download button. It has no third-party font, script, or API dependency.

Run `node --test website/tests/downloadPage.test.cjs` for the focused page checks. For a local preview, serve this directory with any static HTTP server.
