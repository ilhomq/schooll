# Deploying on Firebase (Hosting + Cloud Run + Postgres)

## Why the form says «Нет связи с сервером»
Firebase Hosting only serves **static files** (the `public/` folder). The Node/Express API (`src/server.js`) and the
PostgreSQL database are not running anywhere, so every `/api/*` request returns a 404 page.
Quick check: open `https://my-school-3d28d.web.app/api/health` — it must show `{"ok":true}`.

## Target architecture
```
browser ──► Firebase Hosting (my-school-3d28d.web.app / your domain)
              ├─ /*       static files from public/ (index.html, verify.html, vendor/qrcode.js)
              └─ /api/**  ──rewrite──► Cloud Run service "dsf" (Node/Express) ──► PostgreSQL (Supabase / Neon / Cloud SQL)
```
Everything stays on one origin, so the login cookie works in Safari too. Firebase passes **only a cookie named `__session`**
to the backend — the server already uses that name.

## Steps
0. **Plan & tools.** In the Firebase console switch the project to the **Blaze** (pay-as-you-go) plan — required for Cloud Run
   (the free quota is generous). Install the CLIs: `brew install --cask google-cloud-sdk` and `npm i -g firebase-tools`.
1. **Database (Supabase, free tier).** New project → *SQL Editor* → paste and run `db/schema.sql`.
   *Project Settings → Database → Connection string* → choose **Session pooler** (Cloud Run has no IPv6) and copy the URI
   (URL-encode special characters in the password).
2. **Secrets & env file.** `cp env.yaml.example env.yaml`, paste `DATABASE_URL`, and put two different random values from
   `openssl rand -hex 32` into `JWT_SECRET` and `QR_SECRET`.
3. **Backend → Cloud Run** (run in the project folder):
   ```bash
   gcloud auth login
   gcloud config set project my-school-3d28d
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
   gcloud run deploy dsf --source . --region europe-west1 --allow-unauthenticated --env-vars-file env.yaml
   ```
   The service name (`dsf`) and region (`europe-west1`) must match `firebase.json`.
4. **Frontend + rewrite → Hosting:**
   ```bash
   firebase login
   firebase use my-school-3d28d
   firebase deploy --only hosting
   ```
5. **Test:** `https://my-school-3d28d.web.app/api/health` → `{"ok":true}`; then register, add a document, scan its QR.
6. **First admin:** register normally, then in the Supabase SQL editor:
   `UPDATE users SET role='admin' WHERE email='you@example.com';` and sign in again.
7. **Your own domain:** Firebase console → Hosting → *Add custom domain*. QR codes use the current site address
   (`https://<domain>/verify.html?id=<document id>`), so no code change is needed. Do this **before** printing/issuing real QR codes.

## Troubleshooting
| Symptom | Cause / fix |
|---|---|
| `/api/health` shows a 404 page | `firebase deploy --only hosting` not run, or service name/region in `firebase.json` differ from Cloud Run |
| 500 / «Ошибка сервера» | `gcloud run services logs read dsf --region europe-west1`; usual causes: wrong `DATABASE_URL`, schema not applied («relation does not exist») |
| Login succeeds but you are logged out on reload | cookie name is not `__session` (do not set `COOKIE_NAME`) |
| Form says «Проверьте поля формы» | validation: a full e-mail address (name@domain.tj), password ≥ 8 characters |
| «Too many attempts» for everyone | set `BEHIND_FIREBASE=true` (rate limits use the visitor IP from Fastly-Client-IP) |
| Slow first request after idle | Cloud Run cold start; optional `--min-instances 1` (costs money) |

## Notes
- Do **not** change `QR_SECRET` after documents are issued (all old QR codes would show «tampered»).
- Never commit `env.yaml` / `.env`. For production prefer Google Secret Manager (`--set-secrets`).
- Not using Blaze? Run the whole folder (`npm start`, Express serves the site and the API) on any Node host or VPS — see README.md.
