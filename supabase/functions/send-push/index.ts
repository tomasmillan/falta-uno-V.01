// Supabase Edge Function: sends a push notification to every device of the user
// when a row is inserted in public.notifications (triggered by a Database Webhook).
//
// Secrets (Supabase → Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  — from `npx web-push generate-vapid-keys`
//   VAPID_SUBJECT                        — mailto:info@tmlstudio.online
//   WEBHOOK_SECRET                       — any long random text, also set as a header in the webhook
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import webpush from 'npm:web-push@3.6.7'
import { createClient } from 'npm:@supabase/supabase-js@2.49.4'

interface NotificationRecord {
  id: string
  user_id: string
  title: string
  body: string
  url: string
}

webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT') ?? 'mailto:info@tmlstudio.online',
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!,
)

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

Deno.serve(async (req) => {
  // Only the database webhook may call this function.
  // Safe self-check: only lengths and the start of the PUBLIC key, never the secrets themselves.
  const expected = Deno.env.get('WEBHOOK_SECRET') ?? ''
  const received = req.headers.get('x-webhook-secret') ?? ''
  console.log(
    '[send-push] check:',
    `secret set=${expected.length > 0} length=${expected.length}`,
    `header length=${received.length}`,
    `vapid public starts=${(Deno.env.get('VAPID_PUBLIC_KEY') ?? '').slice(0, 8)}`,
    `vapid private set=${!!Deno.env.get('VAPID_PRIVATE_KEY')}`,
  )
  if (!expected || received !== expected) {
    console.log('[send-push] rejected: missing or wrong x-webhook-secret header')
    return new Response('Unauthorized', { status: 401 })
  }

  const payload = await req.json()
  const record = payload?.record as NotificationRecord | undefined
  console.log('[send-push] webhook received', payload?.type, record?.id)
  if (payload?.type !== 'INSERT' || !record?.user_id) {
    return new Response('Ignored', { status: 200 })
  }

  const { data: devices, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', record.user_id)
  if (error) {
    console.log('[send-push] could not read push_subscriptions:', error.message)
    return new Response(error.message, { status: 500 })
  }
  console.log('[send-push] devices for user:', devices?.length ?? 0)

  const message = JSON.stringify({ title: record.title, body: record.body, url: record.url, tag: record.id })

  const results = await Promise.allSettled(
    (devices ?? []).map(async (d) => {
      try {
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, message, {
          TTL: 60 * 60 * 12,
        })
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        console.log('[send-push] push service refused a device:', status, (err as { body?: string }).body ?? String(err))
        // The device unsubscribed or the subscription expired: forget it.
        if (status === 404 || status === 410) await supabase.from('push_subscriptions').delete().eq('id', d.id)
        throw err
      }
    }),
  )

  const sent = results.filter((r) => r.status === 'fulfilled').length
  console.log('[send-push] sent', sent, 'of', devices?.length ?? 0)
  return new Response(JSON.stringify({ sent, devices: devices?.length ?? 0 }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
