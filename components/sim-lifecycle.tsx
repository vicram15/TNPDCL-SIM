'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useOperationsData, type LiveCommunication } from './operations-data'
import { useSimInventory } from './sim-inventory-context'

export type ConnectionStatus = 'Working' | 'Not working' | 'Pending review' | 'Approved' | 'Rejected' | 'Unknown'
export type SimConnection = {
  sim: string
  provider: string
  plant: string
  district: string
  type: string
  lastCommunication: string
  inactiveDays: number
  status: ConnectionStatus
  lifecycleStatus: 'Active' | 'Deactivated'
}

export type DeactivationRecord = {
  id: string
  simId: string
  plantId: string
  lastCommunication: string
  inactiveDays: number
  criticality: 'Critical'
  deactivatedAt: string
  reason: string
  administrator: string
  source: 'SIM Management' | 'Communication Inactivity Monitor'
}

export function daysSinceCommunication(connection: Pick<SimConnection, 'lastCommunication' | 'inactiveDays'>, now = new Date()) {
  const date = new Date(connection.lastCommunication)
  if (Number.isNaN(date.getTime())) return connection.inactiveDays
  return Math.max(0, Math.floor((now.getTime() - date.getTime()) / 86400000))
}

function sourceConnectionStatus(event: LiveCommunication): ConnectionStatus {
  const source = event.communicationStatus.trim().toLowerCase()
  if (!source) return 'Unknown'
  if (['working', 'online', 'connected', 'success', 'successful', 'ok'].includes(source)) return 'Working'
  if (['not working', 'offline', 'disconnected', 'failed', 'failure', 'error'].includes(source)) return 'Not working'
  return 'Pending review'
}

function toDateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
}

type LifecycleContextValue = {
  connections: SimConnection[]
  history: DeactivationRecord[]
  loaded: boolean
  deactivate: (simId: string, source: DeactivationRecord['source'], reason?: string) => DeactivationRecord | null
  recordPlantDeactivation: (plant: Pick<SimConnection, 'plant' | 'provider' | 'district' | 'type' | 'lastCommunication' | 'inactiveDays'>) => DeactivationRecord | null
  reactivate: (simId: string) => void
  updateReviewStatus: (simId: string, status: ConnectionStatus) => void
}
const LifecycleContext = createContext<LifecycleContextValue | null>(null)
const STORAGE_KEY = 'tnpdcl-sim-live-lifecycle-v1'
type SavedState = { deactivated?: string[]; reviewed?: Record<string, ConnectionStatus>; history?: DeactivationRecord[] }

export function SimLifecycleProvider({ children }: { children: React.ReactNode }) {
  const { plants, communications } = useOperationsData()
  const { records } = useSimInventory()
  const [saved, setSaved] = useState<SavedState>({})
  const [loaded, setLoaded] = useState(false)
  const [locks, setLocks] = useState<string[]>([])

  useEffect(() => {
    try { setSaved(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as SavedState) } catch { setSaved({}) }
    setLoaded(true)
  }, [])
  useEffect(() => {
    if (!loaded) return
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)) } catch { /* Local simulated lifecycle state is best-effort. */ }
  }, [saved, loaded])

  const connections = useMemo(() => {
    const latest = new Map<string, LiveCommunication>()
    communications.forEach(event => { if (event.simNo && !latest.has(event.simNo)) latest.set(event.simNo, event) })
    const plantById = new Map(plants.map(plant => [plant.id, plant]))
    return records.flatMap(record => {
      const sim = (record.SIM_NO || '').replace(/^'+/, '').trim()
      const event = latest.get(sim)
      if (!sim || !event) return []
      const eventDate = new Date(event.observedAt)
      const inactiveDays = Number.isNaN(eventDate.getTime()) ? 0 : Math.max(0, Math.floor((Date.now() - eventDate.getTime()) / 86400000))
      const plant = plantById.get(event.plantId)
      const deactivated = saved.deactivated?.includes(sim) ?? false
      return [{
        sim,
        provider: plant?.provider ?? '—',
        plant: event.plantId || '—',
        district: plant?.district ?? '—',
        type: plant?.type ?? 'Unspecified',
        lastCommunication: toDateLabel(event.observedAt),
        inactiveDays,
        status: saved.reviewed?.[sim] ?? sourceConnectionStatus(event),
        lifecycleStatus: deactivated ? 'Deactivated' as const : 'Active' as const,
      }]
    })
  }, [records, communications, plants, saved.deactivated, saved.reviewed])
  const history = saved.history ?? []

  const addHistory = useCallback((connection: Pick<SimConnection, 'sim' | 'plant' | 'lastCommunication' | 'inactiveDays'>, source: DeactivationRecord['source'], reason: string) => {
    const deactivatedAt = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata', timeZoneName: 'short' })
    return {
      id: `${connection.sim}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      simId: connection.sim, plantId: connection.plant, lastCommunication: connection.lastCommunication,
      inactiveDays: connection.inactiveDays, criticality: 'Critical' as const, deactivatedAt, reason,
      administrator: 'Local dashboard operator', source,
    }
  }, [])

  const deactivate = useCallback((simId: string, source: DeactivationRecord['source'], reason = 'No successful communication for more than 365 days.') => {
    if (locks.includes(simId)) return null
    const connection = connections.find(item => item.sim === simId)
    if (!connection || connection.lifecycleStatus !== 'Active' || daysSinceCommunication(connection) <= 365) return null
    const record = addHistory(connection, source, reason)
    setLocks(current => [...current, simId])
    setSaved(current => ({ ...current, deactivated: [...new Set([...(current.deactivated ?? []), simId])], history: [record, ...(current.history ?? [])] }))
    return record
  }, [addHistory, connections, locks])

  const recordPlantDeactivation = useCallback((plant: Pick<SimConnection, 'plant' | 'provider' | 'district' | 'type' | 'lastCommunication' | 'inactiveDays'>) => {
    if (plant.inactiveDays <= 365 || locks.includes(plant.plant)) return null
    const record = addHistory({ sim: `UNASSIGNED · ${plant.plant}`, plant: plant.plant, lastCommunication: plant.lastCommunication, inactiveDays: plant.inactiveDays }, 'Communication Inactivity Monitor', 'No successful communication for more than 365 days; SIM number is not present in inventory.')
    setLocks(current => [...current, plant.plant])
    setSaved(current => ({ ...current, history: [record, ...(current.history ?? [])] }))
    return record
  }, [addHistory, locks])

  const reactivate = useCallback((simId: string) => {
    setLocks(current => current.filter(value => value !== simId))
    setSaved(current => ({ ...current, deactivated: (current.deactivated ?? []).filter(value => value !== simId) }))
  }, [])
  const updateReviewStatus = useCallback((simId: string, status: ConnectionStatus) => {
    setSaved(current => ({ ...current, reviewed: { ...(current.reviewed ?? {}), [simId]: status } }))
  }, [])

  const value = useMemo(() => ({ connections, history, loaded, deactivate, recordPlantDeactivation, reactivate, updateReviewStatus }), [connections, history, loaded, deactivate, recordPlantDeactivation, reactivate, updateReviewStatus])
  return <LifecycleContext.Provider value={value}>{children}</LifecycleContext.Provider>
}

export function useSimLifecycle() {
  const value = useContext(LifecycleContext)
  if (!value) throw new Error('useSimLifecycle must be used within SimLifecycleProvider')
  return value
}
