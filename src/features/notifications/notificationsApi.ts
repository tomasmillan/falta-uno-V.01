import { supabase } from '../../lib/supabase'
import type { AppNotification, NotificationType } from '../../types/domain'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

interface NotificationRow {
  id: string
  type: NotificationType
  title: string
  body: string
  url: string
  read_at: string | null
  created_at: string
}

/** The user's latest notifications (RLS returns only their own). */
export async function fetchNotifications(limit = 40): Promise<AppNotification[]> {
  const { data, error } = await client()
    .from('notifications')
    .select('id, type, title, body, url, read_at, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)
    .returns<NotificationRow[]>()
  if (error) throw error
  return data.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    url: n.url,
    read: n.read_at !== null,
    createdAt: n.created_at,
  }))
}

export async function markAllRead() {
  const { error } = await client().rpc('mark_notifications_read')
  if (error) throw error
}

/** Calls `onChange` when the user's notifications change. Returns an unsubscribe function. */
export function subscribeToNotifications(userId: string, onChange: () => void): () => void {
  const sb = supabase
  if (!sb) return () => undefined
  const channel = sb
    .channel(`notifications-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, onChange)
    .subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}
