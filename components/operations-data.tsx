'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { Plant } from './plant-inventory'

export type LiveCommunication = {
  recordId: string
  simNo: string
  plantId: string
  observedAt: string
  communicationStatus: string
  generationMwh: number | null
  reportedMw?: number | null
  simMatched?: boolean
  simInventoryKey?: string
  sourceName: string
  receivedAt: string
  [key: string]: unknown
}

type RawPlant = Record<string, unknown> & { id: string; provider: string; district: string; type: string; capacityMw: number; sourceName: string; updatedAt: string }
export type CommunicationSummary = Record<string, unknown> & {
  totalRecords: number
  currentAssetCount: number
  reportingCount: number
  nonReportingCount: number
  weakSignalCount: number
  unknownCount: number
  healthCounts: Record<string, number>
  inactivityDistribution: Record<string, number>
  criticalInactivityCount?: number
  sourceSystemDates?: string[]
  simMatchedRecords: number
  simUnmatchedRecords: number
}
export type UnverifiedSubstation = { station_name: string; suggestedDistrict?: string | null; verificationStatus: string; sourceRecordCount: number; sourceFiles: Record<string, number>; reason: string }
type DashboardPayload = { plants: RawPlant[]; communications: LiveCommunication[]; communicationSummary: CommunicationSummary; statusCounts: Record<string, number>; batches: Record<string, unknown>[]; inventorySummary: Record<string, unknown>; lastUpdatedAt: string | null; conflictCount: number; districtStats: Record<string, unknown>[]; districtMappings: Record<string, unknown>[]; unverifiedSubstations: UnverifiedSubstation[]; districtMappingSummary: Record<string, unknown> }
type OperationsDataValue = {
  plants: Plant[]
  communications: LiveCommunication[]
  communicationSummary: CommunicationSummary
  statusCounts: Record<string, number>
  batches: Record<string, unknown>[]
  lastUpdatedAt: string | null
  unverifiedSubstations: UnverifiedSubstation[]
  districtMappingSummary: Record<string, unknown>
  loading: boolean
  error: string
  refresh: () => Promise<void>
}

const OperationsDataContext = createContext<OperationsDataValue | null>(null)

function elapsedDays(value: string | undefined): number | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000))
}

function formatCommunication(value?: string) {
  if (!value) return 'No communication records'
  return value.replace('T', ' ').replace(/\.\d+$/, '')
}

export function inactivityCategory(value: string | number | null | undefined) {
  if (value == null || value === '') return 'Unknown'
  const days = Number(value)
  if (!Number.isFinite(days) || days < 0) return 'Unknown'
  if (days < 90) return 'Normal'
  if (days < 180) return 'Watch'
  if (days < 365) return 'Warning'
  return 'Critical'
}

export function OperationsDataProvider({ children }: { children: React.ReactNode }) {
  const [payload, setPayload] = useState<DashboardPayload>({ plants: [], communications: [], communicationSummary: { totalRecords: 0, currentAssetCount: 0, reportingCount: 0, nonReportingCount: 0, weakSignalCount: 0, unknownCount: 0, healthCounts: {}, inactivityDistribution: {}, simMatchedRecords: 0, simUnmatchedRecords: 0 }, statusCounts: {}, batches: [], inventorySummary: {}, lastUpdatedAt: null, conflictCount: 0, districtStats: [], districtMappings: [], unverifiedSubstations: [], districtMappingSummary: {} })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/dashboard-data', { cache: 'no-store' })
      if (!response.ok) throw new Error('Dashboard database is unavailable.')
      setPayload(await response.json() as DashboardPayload)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Dashboard database is unavailable.')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const plants = useMemo(() => {
    const latest = new Map<string, LiveCommunication>()
    payload.communications.forEach(event => {
      if (event.plantId && !latest.has(event.plantId)) latest.set(event.plantId, event)
    })
    const explicitPlants = payload.plants.map(row => {
      const event = latest.get(row.id)
      return {
        id: row.id,
        provider: row.provider || '—',
        district: String(event?.district ?? ''),
        type: row.type || 'Unspecified',
        capacity: `${Number(row.capacityMw || 0).toLocaleString('en-IN')} MW`,
        generation: event?.REPMW != null ? `${String(event.REPMW)} MW reported` : '—',
        comm: formatCommunication(event?.observedAt),
        status: String(event?.COMMUNICATION_HEALTH ?? row.status ?? 'Unknown'),
        inactive: elapsedDays(event?.observedAt),
        lastCommunicationAt: event?.observedAt,
        sourceName: row.sourceName,
        sourceType: String(event?.sourceType ?? 'live'),
        receivedAt: String(event?.receivedAt ?? row.updatedAt),
        sectionName: String(event?.SECTIONNAME ?? row.sectionName ?? ''),
        substationName: String(event?.SUBSTATIONNAME ?? row.substationName ?? ''),
        canonicalStationName: String(event?.canonicalStationName ?? ''),
        mappingStatus: String(event?.mappingStatus ?? 'unverified'),
        serviceNo: String(event?.SERVICENO ?? ''),
        meterNo: String(event?.METERNO ?? ''),
        reporting: String(event?.REPORTING ?? ''),
        nonReportingDays: event?.NONREPORTINGDAYS == null ? null : String(event.NONREPORTINGDAYS),
        signal: event?.SIGNAL == null ? null : String(event.SIGNAL),
        signalStatus: String(event?.SIGNALSTATUS ?? ''),
        modemType: String(event?.MODEMTYPE ?? ''),
        installedMw: String(event?.INSTALLEDMW ?? event?.INSMW ?? ''),
        reportedMw: String(event?.REPORTEDMW ?? event?.REPMW ?? ''),
        simMatched: event?.simMatched === true,
        communicationHealth: String(event?.COMMUNICATION_HEALTH ?? 'unknown'),
      } satisfies Plant
    })
    const plantIds = new Set(explicitPlants.map(plant => plant.id))
    const communicationPlants = [...latest.entries()].filter(([id]) => !plantIds.has(id)).map(([id, event]) => {
      const days = Number(event.NONREPORTINGDAYS)
      const healthy = event.communicationStatus === 'reporting_healthy'
      const reporting = event.communicationStatus === 'reporting_weak_signal'
      const status = healthy ? 'Reporting · healthy signal' : reporting ? 'Reporting · weak signal' : event.communicationStatus === 'non_reporting' ? 'Non-reporting' : 'Unknown / incomplete'
      return {
        id, provider: String(event.WEGNAME || '—'), district: String(event.district || ''), type: 'Communication record',
        capacity: event.INSTALLEDMW ? `${String(event.INSTALLEDMW)} MW` : '—',
        generation: event.REPORTEDMW ? `${String(event.REPORTEDMW)} MW reported` : '—',
        comm: formatCommunication(event.observedAt), status,
        inactive: Number.isFinite(days) ? days : elapsedDays(event.observedAt),
        lastCommunicationAt: event.observedAt, sourceName: event.sourceName,
        sourceType: String(event.sourceType ?? 'live'),
        receivedAt: String(event.receivedAt ?? ''),
        sectionName: String(event.SECTIONNAME ?? ''), substationName: String(event.SUBSTATIONNAME ?? ''),
        canonicalStationName: String(event.canonicalStationName ?? ''), mappingStatus: String(event.mappingStatus ?? 'unverified'),
        serviceNo: String(event.SERVICENO ?? ''), meterNo: String(event.METERNO ?? ''),
        reporting: String(event.REPORTING ?? ''), nonReportingDays: event.NONREPORTINGDAYS == null ? null : String(event.NONREPORTINGDAYS),
        signal: event.SIGNAL == null ? null : String(event.SIGNAL), signalStatus: String(event.SIGNALSTATUS ?? ''), modemType: String(event.MODEMTYPE ?? ''),
        installedMw: String(event.INSTALLEDMW ?? event.INSMW ?? ''), reportedMw: String(event.REPORTEDMW ?? event.REPMW ?? ''),
        simMatched: event.simMatched === true, communicationHealth: event.communicationStatus,
      } satisfies Plant
    })
    return [...explicitPlants, ...communicationPlants]
  }, [payload.plants, payload.communications])

  const value = useMemo(() => ({ plants, communications: payload.communications, communicationSummary: payload.communicationSummary, statusCounts: payload.statusCounts, batches: payload.batches, lastUpdatedAt: payload.lastUpdatedAt, unverifiedSubstations: payload.unverifiedSubstations, districtMappingSummary: payload.districtMappingSummary, loading, error, refresh }), [plants, payload, loading, error, refresh])
  return <OperationsDataContext.Provider value={value}>{children}</OperationsDataContext.Provider>
}

export function useOperationsData() {
  const value = useContext(OperationsDataContext)
  if (!value) throw new Error('useOperationsData must be used inside OperationsDataProvider')
  return value
}
