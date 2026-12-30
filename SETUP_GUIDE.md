# RadEze PACS Notifier — Zero-Cost ($0/mo) Web App + Cloudflare Worker Setup

## Architecture & Security Highlights
- **Frontend (`dist/` on GitHub Pages, $0/mo):** React + Vite + TypeScript PWA with strict CSP, no stored passwords, HMAC-signed 24h session tokens, XSS sanitization, and safe URL validation.
- **Backend Proxy & 24/7 Cron (`cloudflare_worker/worker.js`, $0/mo Free Tier):**
  - Origin-locked CORS (`ALLOWED_ORIGIN` restricted to your `https://<username>.github.io`).
  - Automatic silent re-login whenever RadEze returns `HTTP 401`/`403` (keeps both Web App and 24/7 alerts authenticated without logout interruptions).
  - Encrypted Worker Secrets (`RADEZE_EMAIL`, `RADEZE_PASSWORD`, `WORKER_SESSION_SECRET`, `WORKER_PASSCODE`, `TG_BOT_TOKEN`, `WA_API_TOKEN`) never exposed in your public GitHub repository.
  - 1-minute Cron Trigger checks `radeze.com` 24/7 even when all browsers/PCs are closed and dispatches Telegram (`Click to View` / `Click to Report`) & WhatsApp alerts.

## Secrets Required in Cloudflare Worker
Set these inside Cloudflare Dashboard (**Workers & Pages -> your worker -> Settings -> Variables & Secrets**, or `npx wrangler secret put <NAME>`):
- `WORKER_SESSION_SECRET` (required): Any random 32+ character secret string (e.g. from `openssl rand -hex 32`)
- `RADEZE_EMAIL` & `RADEZE_PASSWORD`: RadEze account credentials for auto-relogin & 24/7 cron polling
- `WORKER_PASSCODE` (optional): Clinic passcode if you want staff to log in without typing the master RadEze password
- `TG_BOT_TOKEN`, `TG_CHAT_ID`, `TG_CHANNEL_ID` (optional): For 24/7 Telegram alerts & direct sharing
- `WA_API_URL`, `WA_API_TOKEN`, `WA_RECIPIENTS` (optional): For 24/7 WhatsApp API alerts

Also set plain environment variables in `cloudflare_worker/wrangler.toml`:
- `ALLOWED_ORIGIN = "https://YOUR_GITHUB_USERNAME.github.io"`
- Create 1 free KV Namespace (`PACS_KV`) and paste its ID into `cloudflare_worker/wrangler.toml`.
