'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { SimInventoryRecord, SimInventorySummary } from '@/lib/sim-inventory'

type SimInventoryData = {
  records: SimInventoryRecord[]
  summary: SimInventorySummary | null
  batches: Record<string, unknown>[]
  conflictCount: number
  loading: boolean
  error: string
  refresh: () => Promise<void>
}
const SimInventoryContext = createContext<SimInventoryData | null>(null)

export function SimInventoryProvider({ children }: { children: React.ReactNode }) {
  const [records, setRecords] = useState<SimInventoryRecord[]>([])
  const [summary, setSummary] = useState<SimInventorySummary | null>(null)
  const [batches, setBatches] = useState<Record<string, unknown>[]>([])
  const [conflictCount, setConflictCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/sim-inventory', { cache: 'no-store' })
      if (!response.ok) throw new Error('SIM inventory database is unavailable.')
      const data = await response.json()
      setRecords(data.records ?? [])
      setSummary(data.summary ?? null)
      setBatches(data.batches ?? [])
      setConflictCount(data.conflictCount ?? 0)
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'SIM inventory database is unavailable.') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const value = useMemo(() => ({ records, summary, batches, conflictCount, loading, error, refresh }), [records, summary, batches, conflictCount, loading, error, refresh])
  return <SimInventoryContext.Provider value={value}>{children}</SimInventoryContext.Provider>
}

export function useSimInventory() {
  const value = useContext(SimInventoryContext)
  if (!value) throw new Error('useSimInventory must be used inside SimInventoryProvider')
  return value
}
