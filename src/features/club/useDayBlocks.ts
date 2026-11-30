import { useCallback, useEffect, useState } from 'react'
import type { CourtBlock } from '../../types/domain'
import { fetchDayBlocks, subscribeToBlocks } from './clubApi'

/** Court blocks of a club on a local day, kept fresh in real time. */
export function useDayBlocks(clubId: string | undefined, day: string) {
  const [blocks, setBlocks] = useState<CourtBlock[]>([])

  const load = useCallback(async () => {
    if (!clubId) return
    try {
      setBlocks(await fetchDayBlocks(clubId, day))
    } catch {
      setBlocks([])
    }
  }, [clubId, day])

  useEffect(() => {
    load()
    return subscribeToBlocks(load)
  }, [load])

  return { blocks, reload: load }
}
