'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, Download, Eye, EyeOff, FileUp, Radio, Search, Smartphone, X } from 'lucide-react'
import type { SimInventoryRecord } from '@/lib/sim-inventory'
import { useSimInventory } from './sim-inventory-context'
import { useOperationsData } from './operations-data'
import SimMappingSection from './sim-mapping-section'
import mergedSimMapping from '@/public/data/airtel-sim-ip-merged.json'

const LIFECYCLE_KEY = 'tnpdcl-sim-inventory-simulated-lifecycle-v1'
const SIM_ACTION_LOG_KEY = 'tnpdcl-sim-inventory-simulated-action-log-v1'
const fields = ['MOBILE_NUMBER', 'SIM_NO', 'SIM_IMSI', 'SIM_STATUS', 'PLAN_NAME', 'ACTIVATION_DATE', 'ONBOARDING_DATE'] as const
const privateFields = new Set(['APN1', 'IP_ADDRESS1', 'SIM_INVENTORY_KEY'])
const inactivityCategories = ['Normal', 'Watch', 'Warning', 'High Risk', 'Critical', 'Unknown'] as const
const mergedMapFields = ['SECTIONNAME', 'SUBSTATIONNAME', 'WEGNAME', 'SERVICENO', 'METERNO', 'SSWEGID'] as const
const mergedMapRecords = mergedSimMapping.records as Array<Record<string, string>>
const mergedMapCount = mergedMapRecords.filter(record => mergedMapFields.every(field => String(record[field] ?? '').trim())).length
const mergedUnmappedCount = mergedMapRecords.length - mergedMapCount
type SimCommunicationDate = { timestamp: string; asOf?: string; sourceType: string }
type SimDisplayRecord = SimInventoryRecord & Record<string, string>
type SimActionLogEntry = {
  id: string
  simKey: string
  simNumber: string
  mobileNumber: string
  imsi: string
  action: 'Deactivated' | 'Restored'
  recordedAt: string
  lastCommunication: string
  elapsedDays: number | null
  sourceStatus: string
}

function identifier(value: string | undefined) { return (value ?? '').trim().replace(/^'+/, '').trim() }
function mask(value: string | undefined) {
  const clean = identifier(value)
  if (/e[+-]?\d+/i.test(clean)) return '••••'
  return clean.length <= 6 ? '••••' : `${'•'.repeat(Math.min(12, clean.length - 4))}${clean.slice(-4)}`
}
function dateLabel(value: string | undefined) { return (value ?? '').trim().replace(/^\t+/, '') || '—' }
function csvCell(value: string) { return `"${value.replaceAll('"', '""')}"` }
function inactivityCategory(days: number | null) {
  if (days === null) return 'Unknown'
  if (days <= 31) return 'Normal'
  if (days <= 182) return 'Watch'
  if (days <= 274) return 'Warning'
  if (days <= 365) return 'High Risk'
  return 'Critical'
}
function formatCommunicationDate(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
}
function elapsedDays(value?: string, asOf?: string) {
  if (!value) return null
  const date = new Date(value)
  const reference = asOf ? new Date(asOf) : new Date()
  if (Number.isNaN(date.getTime()) || Number.isNaN(reference.getTime()) || date.getTime() > reference.getTime()) return null
  return Math.floor((reference.getTime() - date.getTime()) / 86_400_000)
}
function communicationElapsedDays(communication?: SimCommunicationDate) {
  if (!communication) return null
  if (communication.sourceType === 'manual_import' && communication.asOf) {
    const snapshotEnd = new Date(communication.asOf)
    if (Number.isNaN(snapshotEnd.getTime())) return null
    // SYSTEMRTC is a date-only workbook snapshot (midnight). Compare to the
    // end of that source day so same-day LASTUPDATEDRTC values remain valid.
    snapshotEnd.setHours(23, 59, 59, 999)
    return elapsedDays(communication.timestamp, snapshotEnd.toISOString())
  }
  return elapsedDays(communication.timestamp)
}
function sourceInactivityDays(record: Record<string, string>) {
  const value = String(record.NONREPORTINGDAYS ?? '').trim()
  if (!value) return null
  const days = Number(value)
  return Number.isFinite(days) && days >= 0 ? Math.floor(days) : null
}
function inventoryRowElapsedDays(record: Record<string, string>, communication?: SimCommunicationDate) {
  return sourceInactivityDays(record) ?? communicationElapsedDays(communication)
}

export default function SimManagement() {
  const { records, loading: inventoryLoading, error: inventoryError, refresh } = useSimInventory()
  const { communications, communicationSummary } = useOperationsData()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('All statuses')
  const [inactivityFilter, setInactivityFilter] = useState('All categories')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [showIdentifiers, setShowIdentifiers] = useState(true)
  const [selected, setSelected] = useState<SimDisplayRecord | null>(null)
  const [pending, setPending] = useState<SimDisplayRecord | null>(null)
  const [simulated, setSimulated] = useState<string[]>([])
  const [actionLog, setActionLog] = useState<SimActionLogEntry[]>([])
  const [loaded, setLoaded] = useState(false)
  const importInput = useRef<HTMLInputElement>(null)

  const communicationByInventoryKey = useMemo(() => {
    const latest = new Map<string, { timestamp: string; asOf?: string; sourceType: string }>()
    communications.forEach(event => {
      if (!event.simInventoryKey) return
      // `observedAt` can be a database receive-time fallback, not a last
      // communication time. Only use the source LASTUPDATEDRTC field here.
      const timestamp = String(event.LASTUPDATEDRTC_ISO || '')
      if (!timestamp || Number.isNaN(new Date(timestamp).getTime())) return
      const current = latest.get(event.simInventoryKey)
      if (!current || new Date(timestamp).getTime() > new Date(current.timestamp).getTime()) {
        latest.set(event.simInventoryKey, {
          timestamp,
          asOf: String(event.SYSTEMRTC_ISO || '') || undefined,
          sourceType: String(event.sourceType || ''),
        })
      }
    })
    return latest
  }, [communications])

  const inventoryByImsi = useMemo(() => new Map<string, SimInventoryRecord>(records.map(record => [identifier(record.SIM_IMSI), record] as const)), [records])
  const communicationByImsi = useMemo(() => {
    const latest = new Map<string, SimCommunicationDate>()
    records.forEach(record => {
      const imsi = identifier(record.SIM_IMSI)
      const communication = communicationByInventoryKey.get(record.SIM_INVENTORY_KEY ?? '')
      if (!imsi || !communication) return
      const current = latest.get(imsi)
      if (!current || new Date(communication.timestamp).getTime() > new Date(current.timestamp).getTime()) latest.set(imsi, communication)
    })
    return latest
  }, [records, communicationByInventoryKey])
  const simRecords = useMemo(() => {
    const mergedImsis = new Set(mergedMapRecords.map(row => identifier(row.SIM_IMSI)).filter(Boolean))
    const mergedRows: SimDisplayRecord[] = mergedMapRecords.map((row, index) => {
      const inventory = inventoryByImsi.get(identifier(row.SIM_IMSI))
      return {
        ...row,
        SIM_IMSI: identifier(row.SIM_IMSI),
        SIM_NO: inventory?.SIM_NO ?? '',
        SIM_STATUS: inventory?.SIM_STATUS ?? '',
        PLAN_NAME: inventory?.PLAN_NAME ?? '',
        SIM_INVENTORY_KEY: inventory?.SIM_INVENTORY_KEY ?? '',
        MERGED_SOURCE_ROW: String(index + 2),
      } as unknown as SimDisplayRecord
    })
    const additionalInventoryRows: SimDisplayRecord[] = records.filter(record => !mergedImsis.has(identifier(record.SIM_IMSI))) as SimDisplayRecord[]
    return [...mergedRows, ...additionalInventoryRows]
  }, [records, inventoryByImsi])

  useEffect(() => {
    try { setSimulated(JSON.parse(localStorage.getItem(LIFECYCLE_KEY) ?? '[]') as string[]) } catch { setSimulated([]) }
    try {
      const saved = JSON.parse(localStorage.getItem(SIM_ACTION_LOG_KEY) ?? '[]') as Array<Omit<SimActionLogEntry, 'action'> & { action: string }>
      setActionLog(saved.map(entry => ({ ...entry, action: entry.action === 'Deactivation simulated' || entry.action === 'Deactivated' ? 'Deactivated' as const : 'Restored' as const })))
    } catch { setActionLog([]) }
    setLoaded(true)
  }, [])
  useEffect(() => { if (inventoryError) setError(inventoryError) }, [inventoryError])
  useEffect(() => {
    if (loaded) {
      try { localStorage.setItem(LIFECYCLE_KEY, JSON.stringify(simulated)) } catch { /* Keep this demo-only overlay in memory if browser storage is unavailable. */ }
    }
  }, [simulated, loaded])
  useEffect(() => {
    if (loaded) {
      try { localStorage.setItem(SIM_ACTION_LOG_KEY, JSON.stringify(actionLog)) } catch { /* Keep this demo-only activity log in memory if browser storage is unavailable. */ }
    }
  }, [actionLog, loaded])

  const statuses = useMemo(() => Array.from(new Set(simRecords.map(record => identifier(record.SIM_STATUS) || '(blank)'))).sort(), [simRecords])
  const filtered = useMemo(() => simRecords.filter(record => {
    const matchesStatus = status === 'All statuses' || (identifier(record.SIM_STATUS) || '(blank)') === status
    const communication = communicationByImsi.get(identifier(record.SIM_IMSI))
    const matchesCategory = inactivityFilter === 'All categories' || inactivityCategory(inventoryRowElapsedDays(record, communication)) === inactivityFilter
    const haystack = Object.entries(record).filter(([key]) => !privateFields.has(key)).map(([, value]) => value).join(' ').toLowerCase()
    return matchesStatus && matchesCategory && haystack.includes(query.trim().toLowerCase())
  }), [simRecords, status, inactivityFilter, query, communicationByImsi])
  const communicationSnapshotDate = [...(communicationSummary.sourceSystemDates ?? [])].filter(Boolean).sort().at(-1)
  const recencyCounts = useMemo(() => {
    const counts: Record<(typeof inactivityCategories)[number], number> = { Normal: 0, Watch: 0, Warning: 0, 'High Risk': 0, Critical: 0, Unknown: 0 }
    simRecords.forEach(record => {
      const communication = communicationByImsi.get(identifier(record.SIM_IMSI))
      counts[inactivityCategory(inventoryRowElapsedDays(record, communication))] += 1
    })
    return counts
  }, [simRecords, communicationByImsi])
  const matchedCommunicationCount = simRecords.filter(record => Boolean(communicationByImsi.get(identifier(record.SIM_IMSI))?.timestamp)).length
  const recencyCards = [
    { label: 'TOTAL SIMS', value: simRecords.length, detail: 'Merged Airtel SIM records', icon: Smartphone, tone: 'green' },
    { label: 'MATCHED COMMUNICATION', value: matchedCommunicationCount, detail: 'Exact IMSI timestamp relationship', icon: Activity, tone: 'blue' },
    { label: 'NORMAL', value: recencyCounts.Normal, detail: 'Up to 1 month', icon: CheckCircle2, tone: 'green' },
    { label: 'WATCH', value: recencyCounts.Watch, detail: '2–6 months', icon: Activity, tone: 'blue' },
    { label: 'WARNING', value: recencyCounts.Warning, detail: '6–9 months', icon: AlertTriangle, tone: 'amber' },
    { label: 'HIGH RISK', value: recencyCounts['High Risk'], detail: '9–12 months', icon: AlertTriangle, tone: 'orange' },
    { label: 'CRITICAL', value: recencyCounts.Critical, detail: 'Over 365 days', icon: AlertTriangle, tone: 'red' },
    { label: 'UNKNOWN', value: recencyCounts.Unknown, detail: 'No verified SIM timestamp', icon: Radio, tone: 'violet' },
  ]

  async function importFile(file?: File) {
    if (!file) return
    setError(''); setNotice('')
    const token = window.prompt('Enter the authorized import token') || ''
    if (!token) { setError('A configured import token is required.'); return }
    const form = new FormData(); form.set('file', file)
    try {
      const response = await fetch('/api/sim-inventory', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Import failed.')
      await refresh(); setStatus('All statuses'); setQuery('')
      setNotice(`Added ${result.summary.insertedRecords} records from ${result.summary.sourceFilename}; ${result.summary.duplicateRecords} duplicates, ${result.summary.conflictRecords} conflicts, ${result.summary.rejectedRecords} rejected.`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Import failed.') }
    finally { if (importInput.current) importInput.current.value = '' }
  }

  function exportCsv() {
    if (!simRecords.length) return
    const headers = [...Object.keys(simRecords[0] ?? {}).filter(key => !privateFields.has(key)), 'LAST_COMMUNICATION', 'ELAPSED_DAYS', 'INACTIVITY_AS_OF', 'INACTIVITY_CATEGORY', 'SIMULATED_LIFECYCLE_STATUS']
    const lines = [headers.map(csvCell).join(','), ...filtered.map(record => headers.map(key => {
      const communication = communicationByImsi.get(identifier(record.SIM_IMSI))
      const days = inventoryRowElapsedDays(record, communication)
      const derived: Record<string, string> = {
        LAST_COMMUNICATION: formatCommunicationDate(communication?.timestamp),
        ELAPSED_DAYS: days === null ? '' : String(days),
        INACTIVITY_AS_OF: sourceInactivityDays(record) !== null ? `${mergedSimMapping.sourceFilename}: NONREPORTINGDAYS` : communication?.sourceType === 'manual_import' ? communication.asOf ?? '' : new Date().toISOString(),
        INACTIVITY_CATEGORY: inactivityCategory(days),
        SIMULATED_LIFECYCLE_STATUS: simulated.includes(identifier(record.SIM_NO) || identifier(record.SIM_IMSI)) ? 'Deactivated (simulated)' : 'Unchanged',
      }
      const raw = derived[key] ?? record[key] ?? ''
      const protectedField = ['SIM_NO', 'SIM_IMSI', 'MOBILE_NUMBER'].includes(key)
      return csvCell(protectedField && !showIdentifiers ? mask(raw) : raw)
    }).join(','))]
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a')
    anchor.href = url; anchor.download = `sim-inventory-${new Date().toISOString().slice(0, 10)}.csv`; anchor.click(); URL.revokeObjectURL(url)
  }

  function confirmSimulation() {
    if (!pending) return
    const key = identifier(pending.SIM_NO) || identifier(pending.SIM_IMSI)
    const communication = communicationByImsi.get(identifier(pending.SIM_IMSI))
    const days = inventoryRowElapsedDays(pending, communication)
    if (days === null || days <= 365) return
    setSimulated(current => current.includes(key) ? current : [...current, key])
    setActionLog(current => [...current, {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      simKey: key,
      simNumber: identifier(pending.SIM_NO),
      mobileNumber: identifier(pending.MOBILE_NUMBER),
      imsi: identifier(pending.SIM_IMSI),
      action: 'Deactivated' as const,
      recordedAt: new Date().toISOString(),
      lastCommunication: communication?.timestamp ?? '',
      elapsedDays: days,
      sourceStatus: pending.SIM_STATUS ?? '',
    }].slice(-500))
    setNotice(`${mask(pending.SIM_NO)} marked Deactivated in the SIM activity log after ${days} source inactivity days. Imported status and carrier connection were not changed.`)
    setPending(null)
  }

  function displayed(field: string, value?: string) {
    if (['SIM_NO', 'SIM_IMSI', 'MOBILE_NUMBER'].includes(field) && !showIdentifiers) return mask(value)
    return value || '—'
  }

  return <section className="sim-management" aria-labelledby="sim-title">
        <div className="page-heading sim-page-heading"><div><div className="page-kicker"><span className="live-dot"/> AIRTEL INVENTORY <span className="kicker-divider">/</span> <span className="demo-label">DATABASE INVENTORY · COMMUNICATION MATCHES</span></div><h1 id="sim-title">SIM Inventory</h1><p>SIM communication recency and inactivity are calculated from the latest verified communication timestamp.</p></div><div className="heading-actions"><button className="outline-button" onClick={() => setShowIdentifiers(value => !value)}>{showIdentifiers ? <EyeOff /> : <Eye />}{showIdentifiers ? 'Mask identifiers' : 'Reveal identifiers'}</button><button className="outline-button" onClick={() => importInput.current?.click()}><FileUp /> Import CSV</button><button className="primary-button" onClick={exportCsv} disabled={!filtered.length}><Download /> Export CSV</button><input ref={importInput} type="file" accept=".csv,text/csv" hidden onChange={event => importFile(event.target.files?.[0])}/></div></div>
    {notice && <div className="sim-notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notice"><X /></button></div>}
    {error && <div className="sim-notice" role="alert">{error}<button onClick={() => setError('')} aria-label="Dismiss error"><X /></button></div>}
    {inventoryLoading && !records.length && !simRecords.length && <div className="sim-connection-panel sim-loading">Loading SIM inventory enrichment…</div>}
    {simRecords.length > 0 && <>
      <div className="sim-kpis sim-recency-kpis">{recencyCards.map(card => <article className="sim-kpi" key={card.label}><span className={`sim-kpi-icon sim-${card.tone}`}><card.icon /></span><span className="sim-kpi-label">{card.label}</span><b>{card.value.toLocaleString('en-IN')}</b><small>{card.detail}</small></article>)}</div>
      <section className="sim-recency-visual" aria-label="SIM last communication inactivity distribution">
        <div className="sim-recency-visual-heading"><div><h2>Last communication distribution</h2><p>Inactivity uses the merged workbook NONREPORTINGDAYS value; verified dates are joined by exact IMSI when available.</p></div><strong>{matchedCommunicationCount.toLocaleString('en-IN')} / {simRecords.length.toLocaleString('en-IN')} timestamp matched</strong></div>
        <div className="sim-recency-bar" role="img" aria-label={inactivityCategories.map(category => `${category}: ${recencyCounts[category]}`).join(', ')}>{inactivityCategories.map(category => recencyCounts[category] > 0 && <span key={category} className={`sim-recency-segment sim-recency-${category.toLowerCase().replace(' ', '-')}`} style={{ width: `${simRecords.length ? recencyCounts[category] / simRecords.length * 100 : 0}%` }} title={`${category}: ${recencyCounts[category]}`} />)}</div>
        <div className="sim-recency-legend">{inactivityCategories.map(category => <span key={category}><i className={`sim-recency-dot sim-recency-${category.toLowerCase().replace(' ', '-')}`} />{category}<b>{recencyCounts[category].toLocaleString('en-IN')}</b></span>)}</div>
        <div className="sim-map-coverage-mini">
          <div className="sim-map-coverage-head"><div><b>Plant mapping coverage · {mergedSimMapping.sourceFilename}</b><small>Mapped and unmapped status is determined from the six service and plant fields</small></div><strong>{(mergedMapCount / mergedMapRecords.length * 100).toFixed(1)}% mapped</strong></div>
          <div className="sim-map-mini-bar" role="img" aria-label={`${mergedMapCount} mapped and ${mergedUnmappedCount} unmapped out of ${mergedMapRecords.length} workbook records`}><span style={{ width: `${mergedMapCount / mergedMapRecords.length * 100}%` }} /><i style={{ width: `${mergedUnmappedCount / mergedMapRecords.length * 100}%` }} /></div>
          <div className="sim-map-coverage-legend"><span><i className="mapped"/>Mapped<b>{mergedMapCount.toLocaleString('en-IN')}</b></span><span><i className="unmapped"/>Unmapped<b>{mergedUnmappedCount.toLocaleString('en-IN')}</b></span><span>Total workbook records<b>{mergedMapRecords.length.toLocaleString('en-IN')}</b></span></div>
        </div>
        <p className="sim-recency-data-boundary">The table and inactivity distribution use {mergedSimMapping.sourceFilename} ({mergedMapRecords.length.toLocaleString('en-IN')} source rows). SIM numbers, source status, and communication timestamps are enriched from the database only when SIM_IMSI matches exactly. Inactivity categories use NONREPORTINGDAYS when present; missing values may fall back to the verified timestamp match.</p>
      </section>
      <SimMappingSection />
      <section className="sim-connection-panel sim-action-log" aria-label="SIM action log">
        <div className="sim-panel-heading"><div><h2>SIM action log</h2><p>Local dashboard history only. Imported SIM status and Airtel connection are unchanged.</p></div><span className="sim-total">{actionLog.length.toLocaleString('en-IN')} events</span></div>
        {actionLog.length === 0 ? <p className="sim-action-log-empty">No deactivation actions have been recorded.</p> : <div className="sim-action-log-scroll"><table className="sim-action-log-table"><thead><tr><th>SIM NUMBER</th><th>MOBILE NUMBER</th><th>LAST COMMUNICATION</th><th>INACTIVITY DAYS</th><th>ACTION</th><th>LOGGED AT</th></tr></thead><tbody>{[...actionLog].reverse().slice(0, 20).map(entry => <tr key={entry.id}><td>{entry.simNumber ? (showIdentifiers ? entry.simNumber : mask(entry.simNumber)) : '—'}</td><td>{entry.mobileNumber ? (showIdentifiers ? entry.mobileNumber : mask(entry.mobileNumber)) : '—'}</td><td>{formatCommunicationDate(entry.lastCommunication)}</td><td>{entry.elapsedDays === null ? 'Unknown' : `${entry.elapsedDays} days`}</td><td><span className={entry.action === 'Deactivated' ? 'sim-log-action-deactivated' : 'sim-log-action-undone'}>{entry.action}</span></td><td>{formatCommunicationDate(entry.recordedAt)}</td></tr>)}</tbody></table></div>}
      </section>
      <div className="sim-connection-panel">
        <div className="sim-panel-heading"><div><h2>Imported Airtel SIM records</h2><p>SIM, mobile, and IMSI identifiers are visible by default. Use Mask identifiers to hide them. Workbook mapping rows are enriched by exact IMSI matches only.</p>{communicationSnapshotDate && <p className="sim-snapshot-note">Historical communication snapshot: {new Date(communicationSnapshotDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}. Inactivity is measured at that snapshot, not presented as current live status.</p>}</div><span className="sim-total"><Activity /> {filtered.length.toLocaleString('en-IN')} shown</span></div>
        <div className="sim-filters"><label className="sim-search"><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search SIM, IMSI, plan, mobile…" aria-label="Search SIM inventory"/></label><label className="sim-select"><span>Inactivity</span><select value={inactivityFilter} onChange={event => setInactivityFilter(event.target.value)} aria-label="Filter by inactivity category"><option>All categories</option>{inactivityCategories.map(value => <option key={value}>{value}</option>)}</select><ChevronDown/></label><label className="sim-select"><span>SIM status</span><select value={status} onChange={event => setStatus(event.target.value)}><option>All statuses</option>{statuses.map(value => <option key={value}>{value}</option>)}</select><ChevronDown/></label></div>
        <div className="sim-table-scroll"><table className="sim-table sim-inventory-table"><thead><tr><th>SIM NUMBER</th><th>MOBILE NUMBER</th><th>IMSI</th><th>LAST COMMUNICATION</th><th>INACTIVITY CATEGORY</th><th>SIM STATUS</th><th className="sim-sticky-action-heading">ACTION</th></tr></thead><tbody>{filtered.map((record, index) => {
          const key = identifier(record.SIM_NO) || identifier(record.SIM_IMSI) || String(index)
          const simulatedAction = simulated.includes(key)
          const communication = communicationByImsi.get(identifier(record.SIM_IMSI))
          const days = inventoryRowElapsedDays(record, communication)
          const sourceDays = sourceInactivityDays(record)
          const category = inactivityCategory(days)
          const critical = days !== null && days > 365
          return <tr key={`${key}-${index}`}>
            <td><b>{displayed('SIM_NO', record.SIM_NO)}</b></td>
            <td>{displayed('MOBILE_NUMBER', record.MOBILE_NUMBER)}</td>
            <td>{displayed('SIM_IMSI', record.SIM_IMSI)}</td>
            <td><div>{formatCommunicationDate(communication?.timestamp)}</div><small className="sim-communication-elapsed">{sourceDays !== null ? `${sourceDays.toLocaleString('en-IN')} days from source NONREPORTINGDAYS${communication?.timestamp ? ' · exact IMSI timestamp linked' : ''}` : days === null ? 'No verified SIM communication match' : `${days.toLocaleString('en-IN')} days elapsed from verified timestamp`}</small></td>
            <td><span className={`sim-inactivity-badge sim-inactivity-${category.toLowerCase().replace(' ', '-')}`}><i/>{category}</span></td>
            <td><span className={`sim-state ${record.SIM_STATUS === 'ACTIVATED' ? 'sim-state-working' : record.SIM_STATUS === 'AVAILABLE' ? 'sim-state-pending' : 'sim-state-offline'}`}><i/>{record.SIM_STATUS || '(blank)'}</span>{simulatedAction && <small className="sim-deactivated-date">Dashboard action recorded</small>}</td>
            <td className="sim-inventory-actions">{critical && (simulatedAction ? <span className="sim-action-complete"><CheckCircle2/>Deactivated</span> : <button className="sim-deactivate-button" onClick={() => setPending(record)}>Deactivate SIM</button>)}<button className="sim-row-detail-button" onClick={() => setSelected(record)}>View details</button></td>
          </tr>
        })}{filtered.length === 0 && <tr><td colSpan={7} className="sim-empty">No inventory records match the current search and status filter.</td></tr>}</tbody></table></div>
        <div className="sim-table-footer"><span>Showing <b>{filtered.length.toLocaleString('en-IN')}</b> of <b>{simRecords.length.toLocaleString('en-IN')}</b> merged source rows · filtered CSV export omits private APN and inventory-key fields</span><button onClick={() => { setQuery(''); setStatus('All statuses'); setInactivityFilter('All categories') }}>Clear filters</button></div>
      </div>
      <div className="sim-lifecycle-banner"><AlertTriangle/><span><b>Deactivation is simulated.</b> The action adds a local visual overlay only. It never changes imported SIM_STATUS or disconnects a carrier connection.</span></div>
    </>}
    {selected && <div className="sim-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null) }}><section className="sim-deactivation-modal" role="dialog" aria-modal="true" aria-labelledby="sim-detail-title"><div className="sim-modal-header"><span className="sim-modal-icon"><Smartphone/></span><button onClick={() => setSelected(null)} aria-label="Close SIM details"><X/></button></div><h2 id="sim-detail-title">SIM inventory details</h2><dl className="sim-deactivation-details">{fields.map(field => <div key={field}><dt>{field.replaceAll('_', ' ')}</dt><dd>{field.includes('DATE') ? dateLabel(selected[field]) : displayed(field, selected[field])}</dd></div>)}{(() => { const communication = communicationByImsi.get(identifier(selected.SIM_IMSI)); const days = inventoryRowElapsedDays(selected, communication); return <><div><dt>Last communication</dt><dd>{formatCommunicationDate(communication?.timestamp)}</dd></div><div><dt>Elapsed time</dt><dd>{days === null ? 'Unknown' : `${days} days · ${inactivityCategory(days)}${sourceInactivityDays(selected) !== null ? ' from workbook NONREPORTINGDAYS' : communication?.sourceType === 'manual_import' && communication.asOf ? ` at ${new Date(communication.asOf).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} source snapshot` : ''}`}</dd></div></> })()}{Object.entries(selected).filter(([field]) => !fields.includes(field as typeof fields[number]) && !privateFields.has(field)).map(([field, value]) => <div key={field}><dt>{field.replaceAll('_', ' ')}</dt><dd>{value || '—'}</dd></div>)}</dl><p className="sim-restricted-note">APN is withheld because this dashboard has no authorized-user access control. The SIM IP value shown here comes from the merged workbook.</p><div className="sim-modal-actions"><button className="outline-button" onClick={() => setSelected(null)}>Close</button></div></section></div>}
    {pending && <div className="sim-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setPending(null) }}><section className="sim-deactivation-modal" role="dialog" aria-modal="true" aria-labelledby="sim-deactivation-title"><div className="sim-modal-header"><span className="sim-modal-icon"><AlertTriangle/></span><button onClick={() => setPending(null)} aria-label="Close confirmation"><X/></button></div><h2 id="sim-deactivation-title">Confirm SIM deactivation</h2><p className="sim-modal-copy">This records a local dashboard action only. Imported SIM status is not changed and no Airtel disconnection request is sent.</p><dl className="sim-deactivation-details"><div><dt>SIM number</dt><dd>{displayed('SIM_NO', pending.SIM_NO)}</dd></div><div><dt>Last communication</dt><dd>{formatCommunicationDate(communicationByImsi.get(identifier(pending.SIM_IMSI))?.timestamp)}</dd></div><div><dt>Source inactivity days</dt><dd>{inventoryRowElapsedDays(pending, communicationByImsi.get(identifier(pending.SIM_IMSI))) ?? 'Unknown'}</dd></div><div><dt>Source SIM_STATUS</dt><dd>{pending.SIM_STATUS}</dd></div></dl><div className="sim-modal-actions"><button className="outline-button" onClick={() => setPending(null)}>Cancel</button><button className="sim-confirm-deactivation" onClick={confirmSimulation}>Deactivate SIM</button></div></section></div>}
  </section>
}
