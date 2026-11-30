# Push notifications setup

One-time setup. Notifications in the app (bell) work without this; this enables push to phones.

## 1. Generate keys (Terminal on your Mac)

```bash
npx web-push generate-vapid-keys   # prints a Public Key and a Private Key
openssl rand -hex 24               # prints a random webhook secret
```

Keep the Private Key and the webhook secret private: they only go into Supabase.

## 2. Edge Function (Supabase dashboard)

1. Edge Functions → Deploy a new function → Via Editor → name `send-push`.
2. Paste `supabase/functions/send-push/index.ts` → Deploy.
3. In the function's settings, turn **off** "Enforce JWT verification" (the function checks its own secret header).
4. Edge Functions → Secrets → add:
   - `VAPID_PUBLIC_KEY` = Public Key
   - `VAPID_PRIVATE_KEY` = Private Key
   - `VAPID_SUBJECT` = `mailto:info@tmlstudio.online`
   - `WEBHOOK_SECRET` = the random text

## 3. Database Webhook (Supabase dashboard)

Database → Webhooks → Create a new hook:
- Name `send-push`, table `notifications`, events **Insert**
- Type **Supabase Edge Functions**, function `send-push`, method POST
- HTTP Headers → add `x-webhook-secret` = the same random text

## 4. Vercel

Settings → Environment Variables → `VITE_VAPID_PUBLIC_KEY` = Public Key (Production) → redeploy.

## Test

Open the installed app → Perfil → Activar notificaciones. From another account, invite yourself to a match: the notification should arrive within seconds. Edge Functions → send-push → Logs shows each send.
