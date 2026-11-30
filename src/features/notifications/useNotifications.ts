import { useCallback, useEffect, useState } from 'react'
import type { AppNotification } from '../../types/domain'
import { fetchNotifications, markAllRead, subscribeToNotifications } from './notificationsApi'

/** Notification history and unread count, kept fresh in real time. */
export function useNotifications(userId: string | undefined) {
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    try {
      setNotifications(await fetchNotifications())
    } catch {
      // Keep the last list; the bell just won't update until the next change.
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    if (!userId) return
    load()
    return subscribeToNotifications(userId, load)
  }, [userId, load])

  const markRead = useCallback(async () => {
    if (!notifications.some((n) => !n.read)) return
    setNotifications((list) => list.map((n) => ({ ...n, read: true })))
    try {
      await markAllRead()
    } catch {
      load()
    }
  }, [notifications, load])

  return { notifications, unread: notifications.filter((n) => !n.read).length, loading, markRead, reload: load }
}
