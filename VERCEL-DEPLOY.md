# Deploying Digital School TJ to Vercel

This project uses Express (Node.js) and PostgreSQL. Vercel can detect the Express entrypoint at `src/server.js`.

## Vercel project settings

- Git repository: `ilhomq/school`
- Root Directory: `./`
- Framework preset: Express (or Other if Express is not offered)
- Build Command: leave empty / default
- Output Directory: leave empty / default
- Install Command: `npm install` (default)

The `public/` directory contains the static website assets. The Express app handles `/api/*` routes.

## Environment variables

Set these in Vercel → Project → Settings → Environment Variables for Production (and Preview if needed):

- `DATABASE_URL` — PostgreSQL connection string from your database provider. Use the provider's connection string and keep it secret.
- `JWT_SECRET` — a random secret of at least 32 characters.
- `QR_SECRET` — a different random secret of at least 32 characters.
- `PGSSL` — `true` for hosted PostgreSQL providers that require TLS; otherwise follow the provider's instructions.
- `NODE_ENV` — `production`
- `COOKIE_NAME` — `__session` (or leave unset to use the app default).

Optional variables: `VERIFY_EXPOSE_DATA=false`, `TRUST_PROXY=1`.

Do not commit `.env`, production passwords, database URLs, or real secrets to GitHub.

## Database setup

Run the SQL in `db/schema.sql` once against the PostgreSQL database before using the app. The app will not be fully functional until `DATABASE_URL`, `JWT_SECRET`, and `QR_SECRET` are configured and the schema is installed.

## Deploy

After committing the Vercel-compatible source changes to the GitHub repository, trigger a deployment from the Vercel dashboard. Vercel detects the Express app from `src/server.js`.
