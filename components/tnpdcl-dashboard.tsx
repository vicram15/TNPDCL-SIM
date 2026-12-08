'use client'

import { useMemo, useRef, useState } from 'react'
import SimManagement from './sim-management'
import InactivityMonitoring from './inactivity-monitoring'
import type { Plant } from './plant-inventory'
import { inactivityCategory, useOperationsData, type UnverifiedSubstation } from './operations-data'
import { daysSinceCommunication, useSimLifecycle } from './sim-lifecycle'
import { downloadReport } from '@/lib/reporting'
import {
  Activity, AlertTriangle, Bell, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, ClipboardList, Download, FileUp, Filter,
  Gauge, LayoutDashboard, Leaf, MapPin, Menu, MoreHorizontal, Radio,
  Search, Settings2, ShieldCheck, Signal, Clock3, SolarPanel, Sun, Map as MapIcon,
  Wind, X,
} from 'lucide-react'

type District = { name: string; plants: number; solar: number; wind: number; capacity: number; reportedMw: number; offline: number; reporting: number; inactive: number; activeRecords: number; inactiveRecords: number; normal: number; watch: number; warning: number; critical: number }

function makeSectionData(plants: Plant[]): District[] {
  const grouped = new Map<string, Plant[]>()
  plants.forEach(plant => {
    const name = plant.district
    if (name) grouped.set(name, [...(grouped.get(name) ?? []), plant])
  })
  return [...grouped].map(([name, rows]) => ({
    name, plants: rows.length,
    solar: rows.filter(row => row.type.toLowerCase() === 'solar').length,
    wind: rows.filter(row => row.type.toLowerCase() === 'wind').length,
    capacity: rows.reduce((sum, row) => sum + (Number.parseFloat(String(row.installedMw ?? row.capacity).replace(/[^0-9.]/g, '')) || 0), 0),
    reportedMw: rows.reduce((sum, row) => sum + (Number.parseFloat(String(row.reportedMw ?? '').replace(/[^0-9.\-]/g, '')) || 0), 0),
    offline: rows.filter(row => row.communicationHealth === 'non_reporting').length,
    reporting: rows.filter(row => ['reporting_healthy', 'reporting_weak_signal'].includes(row.communicationHealth ?? '')).length,
    inactive: rows.filter(row => Number(row.nonReportingDays) >= 90).length,
    activeRecords: rows.filter(row => row.sourceName === 'Active_Airtel_Sims.xlsx').length,
    inactiveRecords: rows.filter(row => row.sourceName === 'Inactive_Airtel_Sims.xlsx').length,
    normal: rows.filter(row => inactivityCategory(row.nonReportingDays) === 'Normal').length,
    watch: rows.filter(row => inactivityCategory(row.nonReportingDays) === 'Watch').length,
    warning: rows.filter(row => inactivityCategory(row.nonReportingDays) === 'Warning').length,
    critical: rows.filter(row => inactivityCategory(row.nonReportingDays) === 'Critical').length,
  })).sort((a, b) => b.plants - a.plants || a.name.localeCompare(b.name))
}

const navigation = [
  { label: 'Operations Dashboard', icon: LayoutDashboard }, { label: 'Geographic Map', icon: MapIcon }, { label: 'Inactivity Monitoring', icon: Clock3 },
  { label: 'Unverified Substations', icon: CircleHelp }, { label: 'SIM Management', icon: Radio },
]

function fmt(n: number) { return n.toLocaleString('en-IN') }

function formatIstTime(date: Date) {
  return new Intl.DateTimeFormat('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  }).format(date) + ' IST'
}
function Status({ status }: { status: string }) {
  const cls = /healthy|online/i.test(status) ? 'status-good' : /weak|warning/i.test(status) ? 'status-warn' : /unknown|incomplete/i.test(status) ? 'status-orange' : 'status-critical'
  return <span className={`status ${cls}`}><i />{status}</span>
}

function CommunicationHealthChart({ counts }: { counts: Record<string, number> }) {
  const items = [
    ['Reporting · healthy signal', counts.reporting_healthy ?? 0, 'legend-solar'],
    ['Reporting · weak signal', counts.reporting_weak_signal ?? 0, 'legend-wind'],
    ['Non-reporting', counts.non_reporting ?? 0, 'status-critical'],
    ['Unknown / incomplete', counts.unknown ?? 0, 'status-warn'],
  ] as const
  const maximum = Math.max(1, ...items.map(([, count]) => count))
  return <div className="communication-health-chart" aria-label="Communication health counts">
    {items.map(([label, count, color]) => <div className="communication-health-row" key={label}>
      <span><i className={color} />{label}</span><div className="communication-health-track"><i style={{ width: `${count / maximum * 100}%` }} /></div><b>{fmt(count)}</b>
    </div>)}
  </div>
}

function InactivityDistribution({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts)
  const max = Math.max(1, ...entries.map(([, count]) => count))
  return <div className="communication-inactivity-chart" aria-label="Non-reporting days distribution">
    {entries.map(([label, count]) => <div key={label}><span>{label}</span><div className="communication-health-track"><i style={{ width: `${count / max * 100}%` }} /></div><b>{fmt(count)}</b></div>)}
  </div>
}

function DistrictGrid({ selected, data, onSelect }: { selected: string; data: District[]; onSelect: (value: string) => void }) {
  const max = Math.max(1, ...data.map(d => d.plants))
  return <div className="district-map" aria-label="Interactive district plant density overview">
    <div className="map-heading"><div><span className="eyebrow">VERIFIED DISTRICTS</span><p>Select a district to inspect mapped communication records</p></div><span className="map-live"><i /> DATABASE DATA</span></div>
    <div className="district-grid">
      {data.map((d, i) => <button key={d.name} onClick={() => onSelect(d.name)} aria-pressed={selected === d.name} title={`${d.name}: ${d.plants} records, ${d.capacity.toFixed(1)} MW installed`} className={`district-tile ${selected === d.name ? 'selected' : ''} ${d.offline > 2 ? 'tile-hot' : ''}`} style={{'--heat': 0.2 + d.plants/max*0.7} as React.CSSProperties}>
        <span className="tile-index">{String(i + 1).padStart(2, '0')}</span><span className="tile-name">{d.name}</span><span className="tile-count">{d.plants}</span>
      </button>)}
    </div>
    {data.length === 0 && <p className="empty-row">No verified district mappings are available in the database yet.</p>}
    <div className="map-footer"><span><i className="key-dot key-low"/> Lower record count</span><div className="heat-key"><i/><i/><i/><i/><i/></div><span>Higher record count</span><span className="map-note">Source section matrix · not to geographic scale</span></div>
  </div>
}

function UnverifiedSubstationsView({ records, onRefresh, onNotice }: { records: UnverifiedSubstation[]; onRefresh: () => Promise<void>; onNotice: (value: string) => void }) {
  const [saving, setSaving] = useState('')
  const confirmMapping = async (record: UnverifiedSubstation) => {
    const token = window.prompt('Enter the authorized import token') || ''
    if (!token) return
    const district = window.prompt(`Confirm or correct the district for ${record.station_name}`, record.suggestedDistrict ?? '')?.trim() || ''
    if (!district) return
    setSaving(record.station_name)
    try {
      const response = await fetch('/api/substation-mappings', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationName: record.station_name, district }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save district mapping.')
      await onRefresh()
      onNotice(`${record.station_name} is now confirmed under ${district}.`)
    } catch (error) { onNotice(error instanceof Error ? error.message : 'Could not save district mapping.') }
    finally { setSaving('') }
  }
  return <section className="panel plant-panel">
    <div className="panel-header plant-header"><div><h2>Unverified Substations</h2><p>Unverified stations are excluded from every district total until an authorized reviewer confirms the district.</p></div><span className="sim-total"><CircleHelp /> {fmt(records.length)} require review</span></div>
    <div className="table-scroll"><table><thead><tr><th>ORIGINAL STATION NAME</th><th>SUGGESTED DISTRICT</th><th>VERIFICATION STATUS</th><th>SOURCE RECORD</th><th>REVIEW REASON</th><th>ACTION</th></tr></thead><tbody>
      {records.length ? records.map(record => <tr key={record.station_name}><td>{record.station_name}</td><td>{record.suggestedDistrict || '—'}</td><td><Status status={record.verificationStatus === 'ambiguous' ? 'Ambiguous · review' : 'Unverified'}/></td><td>{Object.entries(record.sourceFiles).map(([name, count]) => `${name}: ${count}`).join(' · ') || `district mapping.numbers${record.sourceRecordCount ? ` · ${record.sourceRecordCount} communication records` : ''}`}</td><td>{record.reason}</td><td><button className="outline-button compact" disabled={saving === record.station_name} onClick={() => void confirmMapping(record)}>{saving === record.station_name ? 'Saving…' : 'Confirm / correct'}</button></td></tr>) : <tr><td colSpan={6} className="empty-row">All station names are mapped to confirmed districts.</td></tr>}
    </tbody></table></div>
  </section>
}

export default function TnpdclDashboard() {
  const { connections: simConnections, deactivate: deactivateSim, recordPlantDeactivation } = useSimLifecycle()
  const { plants: operationalPlants, communicationSummary, batches, lastUpdatedAt, refresh: refreshOperations, loading: databaseLoading, unverifiedSubstations, districtMappingSummary } = useOperationsData()
  const [activeNav, setActiveNav] = useState('Operations Dashboard')
  const [selectedDistrict, setSelectedDistrict] = useState('All districts')
  const [search, setSearch] = useState('')
  const [plantType, setPlantType] = useState('All types')
  const [statusFilter, setStatusFilter] = useState('All status')
  const [notice, setNotice] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [pendingDeactivationSimId, setPendingDeactivationSimId] = useState<string | null>(null)
  const [pendingPlantDeactivationId, setPendingPlantDeactivationId] = useState<string | null>(null)
  const communicationInput = useRef<HTMLInputElement>(null)
  const districtData = useMemo(() => makeSectionData(operationalPlants), [operationalPlants])
  const district = districtData.find(d => d.name === selectedDistrict)
  const mappedTotals = useMemo(() => districtData.reduce((sum, row) => ({
    assets: sum.assets + row.plants, reporting: sum.reporting + row.reporting, offline: sum.offline + row.offline,
    capacity: sum.capacity + row.capacity, reportedMw: sum.reportedMw + row.reportedMw,
  }), { assets: 0, reporting: 0, offline: 0, capacity: 0, reportedMw: 0 }), [districtData])
  const inactiveReconciliationBatch = batches.find(batch => String(batch.source_name) === 'Inactive_Airtel_Sims.xlsx')
  const inactiveReconciliation = (inactiveReconciliationBatch?.reconciliation ?? {}) as Record<string, unknown>
  const sourceSnapshotDates = communicationSummary.sourceSystemDates ?? []
  const sourceSnapshotDate = sourceSnapshotDates.length ? sourceSnapshotDates.map(value => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))).join(', ') : 'No source timestamp'
  const plantMetrics = useMemo(() => {
    const totalPlants = operationalPlants.length
    const totalCapacity = operationalPlants.reduce((sum, plant) => sum + (Number.parseFloat(String(plant.installedMw ?? '').replace(/[^0-9.]/g, '')) || 0), 0)
    const reportedMw = operationalPlants.reduce((sum, plant) => sum + (Number.parseFloat(String(plant.reportedMw ?? '').replace(/[^0-9.\-]/g, '')) || 0), 0)
    const totalProviders = communicationSummary.currentAssetCount
    const activeProviders = communicationSummary.reportingCount
    const inactiveProviders = communicationSummary.nonReportingCount
    const providerPercent = totalProviders ? (activeProviders / totalProviders) * 100 : 0
    return {
      totalPlants,
      totalCapacity,
      reportedMw,
      totalProviders,
      activeProviders,
      inactiveProviders,
      providerPercent,
    }
  }, [operationalPlants, communicationSummary])
  const deactivationSim = simConnections.find(connection => connection.sim === pendingDeactivationSimId) ?? null
  const deactivationPlant = operationalPlants.find(plant => plant.id === pendingPlantDeactivationId) ?? null
  const simByPlant = new Map(simConnections.map(connection => [connection.plant, connection]))
  const alerts = useMemo(() => {
    const rows = [] as { level: string; title: string; body: string; time: string; code: string }[]
    const last = lastUpdatedAt ? String(lastUpdatedAt).replace('T', ' ').replace(/\.\d+$/, '') : 'No database timestamp'
    if (communicationSummary.nonReportingCount) rows.push({ level: 'critical', title: 'Non-reporting communication assets', body: `${communicationSummary.nonReportingCount.toLocaleString('en-IN')} records have source REPORTING = 0.`, time: last, code: 'NON-REPORTING' })
    if (communicationSummary.weakSignalCount) rows.push({ level: 'warning', title: 'Weak or no signal reported', body: `${communicationSummary.weakSignalCount.toLocaleString('en-IN')} assets marked reporting in the source snapshot have weak or no signal status.`, time: last, code: 'WEAK-SIGNAL' })
    if (communicationSummary.unknownCount) rows.push({ level: 'info', title: 'Communication details incomplete', body: `${communicationSummary.unknownCount.toLocaleString('en-IN')} records have unknown or incomplete communication status.`, time: last, code: 'UNKNOWN-STATUS' })
    if (!rows.length && !databaseLoading) rows.push({ level: 'info', title: 'No communication alerts in this snapshot', body: communicationSummary.totalRecords ? 'Imported communication records report healthy signal.' : 'No communication records have been imported into the database.', time: last, code: 'COMMUNICATION-STATUS' })
    return rows
  }, [communicationSummary, lastUpdatedAt, databaseLoading])
  const monitorPlants = operationalPlants
  const visiblePlants = useMemo(() => monitorPlants.filter(p => (selectedDistrict === 'All districts' || p.district === selectedDistrict) && (plantType === 'All types' || p.type === plantType) && (statusFilter === 'All status' || p.status === statusFilter) && `${p.id} ${p.provider} ${p.sectionName} ${p.substationName} ${p.serviceNo} ${p.meterNo}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(simByPlant.has(b.id)) - Number(simByPlant.has(a.id))), [monitorPlants, simByPlant, selectedDistrict, plantType, statusFilter, search])
  const plantPanel = { current: null as HTMLElement | null }
  const selectDistrict = (name: string) => {
    setSelectedDistrict(name)
    setSearch('')
    setPlantType('All types')
    setStatusFilter('All status')
    window.setTimeout(() => plantPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }
  const confirmPlantDeactivation = () => {
    if (deactivationSim) {
      if (deactivationSim.lifecycleStatus !== 'Active' || daysSinceCommunication(deactivationSim) <= 365) return
      const record = deactivateSim(deactivationSim.sim, 'Communication Inactivity Monitor')
      setPendingDeactivationSimId(null)
      if (record) setNotice(`${deactivationSim.sim} deactivated and logged in SIM Management history.`)
      return
    }
    const inactivityDays = Number(deactivationPlant?.nonReportingDays ?? deactivationPlant?.inactive ?? 0)
    if (!deactivationPlant || !Number.isFinite(inactivityDays) || inactivityDays < 365) return
    const record = recordPlantDeactivation({ plant: deactivationPlant.id, provider: deactivationPlant.provider, district: deactivationPlant.district, type: deactivationPlant.type as 'Solar' | 'Wind', lastCommunication: deactivationPlant.comm, inactiveDays: inactivityDays })
    setPendingPlantDeactivationId(null)
    if (record) setNotice(`Deactivation action for ${deactivationPlant.id} logged in SIM Management history. No SIM identity is assigned to this plant record; no telecom API is connected.`)
  }
  const importCommunicationFile = async (file?: File) => {
    if (!file) return
    const token = window.prompt('Enter the authorized import token') || ''
    if (!token) { setNotice('A configured import token is required to upload communication data.'); return }
    const form = new FormData(); form.set('file', file)
    try {
      const response = await fetch('/api/communication-records', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Workbook import failed.')
      await refreshOperations()
      const reconciliation = result.summary.reconciliation ?? {}
      setNotice(`Added ${result.summary.insertedRecords} communication records from ${result.summary.sourceFilename}; reconciliation: ${reconciliation.uniqueRecords ?? result.summary.insertedRecords} unique, ${reconciliation.duplicateRecords ?? result.summary.duplicateRecords} duplicates, ${reconciliation.conflictingRecords ?? result.summary.conflictRecords} conflicting, ${reconciliation.unmatchedRecords ?? 0} unmatched, ${reconciliation.recordsRequiringManualReview ?? 0} for manual review.`)
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Workbook import failed.') }
    finally { if (communicationInput.current) communicationInput.current.value = '' }
  }
  const title = activeNav === 'Operations Dashboard' ? 'Operations dashboard' : activeNav
  const handleExport = (format: 'csv' | 'pdf') => {
    const rows = [['SSWEG ID','Plant / WEG','Section','Substation','Service no.','Meter no.','Reporting','Non-reporting days','Inactivity category','Last updated','Signal','Signal status','Modem','Installed MW','Reported MW'], ...visiblePlants.map(p => [p.id,p.provider,p.sectionName,p.substationName,p.serviceNo,p.meterNo,p.reporting,p.nonReportingDays,inactivityCategory(p.nonReportingDays),p.comm,p.signal,p.signalStatus,p.modemType,p.installedMw,p.reportedMw])]
    downloadReport(rows, format, 'tnpdcl-communication-report')
    setNotice(`Database communication report downloaded as ${format.toUpperCase()}.`)
  }
  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><span>TN</span><i><Sun /></i></div><div className="brand-title">TNPDCL<span>Renewable Operations</span></div><button className="close-nav" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X /></button></div>
      <div className="workspace-label">OPERATIONS CONSOLE</div>
      <nav className="main-nav" aria-label="Main navigation">
        {navigation.map(({label: navLabel, icon: Icon}, index) => <button key={navLabel} className={`nav-item ${activeNav === navLabel ? 'nav-active' : ''} ${index === 5 ? 'nav-group-gap' : ''}`} onClick={() => { if (navLabel === 'Geographic Map') { window.location.assign('/geographic-map'); return } setActiveNav(navLabel); setMobileOpen(false); if (navLabel === 'Inactivity Monitoring') { setSelectedDistrict('All districts'); setSearch(''); setPlantType('All types'); setStatusFilter('All status'); window.setTimeout(() => plantPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) }}}><Icon /><span>{navLabel}</span>{navLabel === 'Alerts & Notifications' && <b className="nav-count">{alerts.length}</b>}</button>)}
      </nav>
      <div className="sidebar-bottom"><div className="system-status"><span className="pulse"/><span>Database source</span><strong>Polling</strong></div><div className="user-profile"><div className="user-avatar">HQ</div><div className="user-info"><b>Headquarters Admin</b><span>State Operations</span></div><MoreHorizontal /></div></div>
    </aside>
    {mobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="Close menu" />}
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu /></button><div className="breadcrumb">TNPDCL <ChevronRight /> <strong>{title}</strong></div><div className="top-actions"><button className="icon-button" aria-label="Help"><CircleHelp /></button><button className="icon-button notification-button" aria-label="Notifications" onClick={() => setActiveNav('Alerts & Notifications')}><Bell /><i /></button><div className="top-avatar">HQ</div></div></header>
      <div className="content-area">
        {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><X /></button></div>}
        {activeNav === 'Inactivity Monitoring' ? <InactivityMonitoring /> : activeNav === 'SIM Management' ? <SimManagement /> : activeNav === 'Unverified Substations' ? <UnverifiedSubstationsView records={unverifiedSubstations} onRefresh={refreshOperations} onNotice={setNotice}/> : <>
        <div className="page-heading"><div><div className="page-kicker"><span className="live-dot"/> DATABASE OPERATIONS <span className="kicker-divider">/</span> <span className="demo-label">{databaseLoading ? 'SYNCING' : 'SOURCE DATA'}</span></div><h1>{title}</h1><p>Historical workbook source date: {sourceSnapshotDate} · not live status · database refresh {lastUpdatedAt ? String(lastUpdatedAt).slice(0, 16).replace('T', ' ') : '—'}</p></div><div className="heading-actions"><div className="heading-actions export-actions"><input ref={communicationInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={event => importCommunicationFile(event.target.files?.[0])}/><button className="outline-button" onClick={() => communicationInput.current?.click()}><FileUp /> Import XLSX</button><button className="outline-button" onClick={() => handleExport('csv')}><Download /> CSV</button><button className="outline-button" onClick={() => handleExport('pdf')}><Download /> PDF</button></div></div></div>
        {activeNav !== 'Operations Dashboard' && activeNav !== 'Inactivity Monitoring' && <div className="section-context"><div className="context-icon"><Activity /></div><div><b>{activeNav}</b><span>Records and summaries are read from the backend database and refresh automatically.</span></div><button onClick={() => setActiveNav('Operations Dashboard')}>Back to operations dashboard <ChevronRight /></button></div>}
        <section className="kpi-grid" aria-label="Key performance indicators">
          <article className="kpi-card"><div className="kpi-top"><span>Communication records</span><span className="kpi-icon icon-blue"><Radio /></span></div><div className="kpi-value">{fmt(communicationSummary.totalRecords)}</div><div className="kpi-bottom"><span className="kpi-detail">Unique communication records in database</span></div></article>
          <article className="kpi-card"><div className="kpi-top"><span>Reporting</span><span className="kpi-icon icon-green"><Signal /></span></div><div className="kpi-value">{fmt(communicationSummary.reportingCount)} <small>/ {fmt(communicationSummary.currentAssetCount)}</small></div><div className="kpi-bottom"><span className="kpi-detail">Source REPORTING = 1</span><span className="trend">{plantMetrics.providerPercent.toFixed(1)}%</span></div><div className="provider-track"><span style={{ width: `${plantMetrics.providerPercent}%` }} /></div><div className="provider-caption"><span>Reporting</span><span>{fmt(mappedTotals.offline)} non-reporting</span></div></article>
          <article className="kpi-card"><div className="kpi-top"><span>Weak / no signal</span><span className="kpi-icon icon-amber"><Activity /></span></div><div className="kpi-value">{fmt(communicationSummary.weakSignalCount)}</div><div className="kpi-bottom"><span className="kpi-detail">Reporting with weak or no signal</span><span className="trend">{communicationSummary.currentAssetCount ? (100 * communicationSummary.weakSignalCount / communicationSummary.currentAssetCount).toFixed(1) : '0.0'}%</span></div><div className="mini-labels"><span>Health uses REPORTING and SIGNALSTATUS</span></div></article>
          <article className="kpi-card"><div className="kpi-top"><span>Critical inactivity</span><span className="kpi-icon icon-amber"><Clock3 /></span></div><div className="kpi-value">{fmt(communicationSummary.criticalInactivityCount ?? communicationSummary.inactivityDistribution['Critical · 365+ days'] ?? 0)}</div><div className="kpi-bottom"><span className="kpi-detail">Source NONREPORTINGDAYS ≥ 365</span><span className="trend">Historical snapshot</span></div><div className="mini-labels"><span>Age is based on source field, not file label</span></div></article>
          <article className="kpi-card"><div className="kpi-top"><span>Installed / reported</span><span className="kpi-icon icon-violet"><Gauge /></span></div><div className="kpi-value">{plantMetrics.totalCapacity.toLocaleString('en-IN', { maximumFractionDigits: 2 })} <small>MW installed</small></div><div className="kpi-bottom"><span className="kpi-detail">Reported source MW sum</span><span className="trend">{plantMetrics.reportedMw.toLocaleString('en-IN', { maximumFractionDigits: 2 })} MW</span></div><div className="capacity-caption"><span>MW values are power readings; no energy is inferred.</span></div></article>
        </section>
        <section className="middle-grid">
          <article className="panel generation-panel"><div className="panel-header"><div><h2>Communication health</h2><p>Latest imported observation per asset · historical source snapshot {sourceSnapshotDate}</p></div><span className="sim-total"><Activity /> {fmt(communicationSummary.currentAssetCount)} unique assets</span></div><CommunicationHealthChart counts={communicationSummary.healthCounts}/><div className="communication-subheading">Non-reporting days distribution</div><InactivityDistribution counts={communicationSummary.inactivityDistribution}/><div className="chart-foot"><span>Invalid reporting flags <b>{String(communicationSummary.invalidReportingValues ?? 0)}</b></span><span>Flag conflicts <b>{String(communicationSummary.reportingFlagInconsistencies ?? 0)}</b></span><span>Signal / timestamp issues <b>{String(communicationSummary.invalidSignalRecords ?? 0)} / {String(communicationSummary.invalidTimestampRecords ?? 0)}</b></span></div><div className="communication-import-meta">Inactive workbook reconciliation: {String(inactiveReconciliation.uniqueRecords ?? '—')} unique · {String(inactiveReconciliation.duplicateRecords ?? '—')} duplicate · {String(inactiveReconciliation.conflictingRecords ?? '—')} conflicting · {String(inactiveReconciliation.unmatchedRecords ?? '—')} unmatched to existing records · {String(inactiveReconciliation.recordsRequiringManualReview ?? '—')} records for review · sources preserved as separate observations</div></article>
          <article className="panel alerts-panel"><div className="panel-header"><div><h2>Priority alerts</h2><p>Latest database communication status</p></div><span className="sim-total"><Activity /> DB refreshed {lastUpdatedAt ? String(lastUpdatedAt).slice(0, 16).replace('T', ' ') : '—'}</span></div><div className="alert-list">{alerts.map(a=><div className="alert-row" key={a.code}><div className={`alert-symbol alert-${a.level}`}><AlertTriangle /></div><div className="alert-copy"><div className="alert-title-line"><b>{a.title}</b><span className={`alert-tag tag-${a.level}`}>{a.level}</span></div><p>{a.body}</p><span className="alert-meta">{a.code} <i>·</i> {a.time}</span></div></div>)}</div></article>
        </section>
        <section className="district-section"><div className="section-title-row"><div><div className="section-eyebrow">COMMUNICATION MONITORING</div><h2>District communication monitoring</h2><p>District totals from confirmed station mappings; unverified stations excluded</p></div></div><div className="district-layout"><DistrictGrid selected={selectedDistrict} data={districtData} onSelect={selectDistrict}/><aside className="district-detail"><div className="detail-head"><span className="detail-overline">SELECTED DISTRICT</span><button onClick={() => {setSelectedDistrict('All districts'); setSearch('')}}>Reset</button></div><h3>{district?.name || 'All districts'} <MapPin /></h3><div className="district-stats"><div><span>Communication records</span><b>{district ? fmt(district.plants) : fmt(mappedTotals.assets)}</b></div><div><span>Active workbook rows</span><b>{district ? fmt(district.activeRecords) : fmt(districtData.reduce((sum, item) => sum + item.activeRecords, 0))}</b></div><div><span>Inactive workbook rows</span><b>{district ? fmt(district.inactiveRecords) : fmt(districtData.reduce((sum, item) => sum + item.inactiveRecords, 0))}</b></div><div><span>Normal (&lt;90 d)</span><b>{district ? fmt(district.normal) : fmt(districtData.reduce((sum, item) => sum + item.normal, 0))}</b></div><div><span>Watch (90–179 d)</span><b>{district ? fmt(district.watch) : fmt(districtData.reduce((sum, item) => sum + item.watch, 0))}</b></div><div><span>Warning (180–364 d)</span><b>{district ? fmt(district.warning) : fmt(districtData.reduce((sum, item) => sum + item.warning, 0))}</b></div><div><span>Critical (365+ d)</span><b>{district ? fmt(district.critical) : fmt(districtData.reduce((sum, item) => sum + item.critical, 0))}</b></div><div><span>Installed MW</span><b>{district ? `${district.capacity.toFixed(2)} MW` : `${mappedTotals.capacity.toFixed(2)} MW`}</b></div><div><span>Reported MW</span><b>{district ? `${district.reportedMw.toFixed(2)} MW` : `${mappedTotals.reportedMw.toFixed(2)} MW`}</b></div><div><span>Non-reporting</span><b>{district ? fmt(district.offline) : fmt(mappedTotals.offline)}</b></div></div><div className="district-health"><span>Reporting health</span><div><span className="health-track"><i style={{width:`${district ? Math.max(0, 100 * (district.reporting) / Math.max(1, district.plants)) : (100 * mappedTotals.reporting / Math.max(1, mappedTotals.assets))}%`}}/></span><b>{district ? `${(100 * district.reporting / Math.max(1, district.plants)).toFixed(1)}%` : `${(100 * mappedTotals.reporting / Math.max(1, mappedTotals.assets)).toFixed(1)}%`}</b></div></div><div className="district-foot"><span><i className="status-dot dot-online"/> {district ? district.reporting : mappedTotals.reporting} Reporting</span><span><i className="status-dot dot-offline"/> {district ? district.offline : mappedTotals.offline} Non-reporting</span></div><button className="district-plants-link" onClick={() => plantPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>View {district ? fmt(district.plants) : 'all'} communication assets <ChevronRight /></button></aside></div></section>
        <section className="panel plant-panel" ref={node => { plantPanel.current = node }}><div className="panel-header plant-header"><div><h2>{selectedDistrict === 'All districts' ? 'Plant communication records' : `${selectedDistrict} · ${fmt(district?.plants ?? visiblePlants.length)} records`}</h2><p>Verified district mapping · original station names retained · reported MW is power and is not energy generation</p></div><div className="heading-actions export-actions"><button className="outline-button compact" onClick={() => handleExport('csv')}><Download /> CSV</button><button className="outline-button compact" onClick={() => handleExport('pdf')}><Download /> PDF</button></div></div><div className="table-controls"><label className="search-box"><Search /><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search plant, substation, service, meter…" aria-label="Search communication records"/><kbd>⌘ K</kbd></label><div className="filters"><label><Filter /><select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} aria-label="Filter by communication health"><option>All status</option>{Array.from(new Set(operationalPlants.map(p=>p.status))).sort().map(status=><option key={status}>{status}</option>)}</select><ChevronDown /></label></div></div><div className="table-scroll"><table><thead><tr><th>PLANT / SECTION</th><th>SUBSTATION</th><th>SERVICE NO.</th><th>METER NO.</th><th>REPORTING</th><th>NON-REPORTING DAYS</th><th>INACTIVITY CATEGORY</th><th>LAST UPDATED</th><th>SIGNAL / STATUS</th><th>MODEM</th><th>INSTALLED MW</th><th>REPORTED MW</th>{activeNav === 'Inactivity Monitoring' && <th>SIMULATED ACTION</th>}<th><span className="sr-only">Actions</span></th></tr></thead><tbody>{visiblePlants.length ? visiblePlants.map(p=>{const inactive=Number(p.nonReportingDays ?? p.inactive ?? 0);const eligible=inactive>=365;return <tr key={p.id}><td><div className="plant-id"><b>{p.provider || p.id}</b><span>{p.mappingStatus === 'verified' ? (p.canonicalStationName || p.substationName) : 'District unverified'} · {p.id}</span></div></td><td>{p.substationName || '—'}</td><td>{p.serviceNo || '—'}</td><td>{p.meterNo || '—'}</td><td><Status status={p.status}/></td><td>{p.nonReportingDays ?? '—'}</td><td>{inactivityCategory(p.nonReportingDays)}</td><td>{p.comm}</td><td>{p.signal ?? '—'} · {p.signalStatus || 'Unknown'}</td><td>{p.modemType || '—'}</td><td>{p.installedMw || '—'}</td><td>{p.reportedMw || '—'}</td>{activeNav === 'Inactivity Monitoring' && <td>{eligible ? <button className="sim-deactivate-button" onClick={() => setPendingPlantDeactivationId(p.id)}>Record simulated action</button> : <span className="sim-days sim-days-current">Source status retained</span>}</td>}<td><button className="row-more" aria-label={`Details for ${p.id}`} onClick={() => setNotice(`${p.provider} · ${p.substationName} · service ${p.serviceNo || '—'} · meter ${p.meterNo || '—'} · ${p.status}. Communication source details are not shown on this dashboard.`)}><MoreHorizontal /></button></td></tr>}) : <tr><td colSpan={activeNav === 'Inactivity Monitoring' ? 14 : 13} className="empty-row">{databaseLoading ? 'Loading communication records from the database…' : 'No communication records match these filters.'}</td></tr>}</tbody></table></div><div className="table-pagination"><span>Showing <b>{visiblePlants.length}</b> of <b>{selectedDistrict === 'All districts' ? communicationSummary.currentAssetCount : fmt(district?.plants ?? visiblePlants.length)}</b> unique communication assets · refreshed every 15 seconds</span><div><button disabled aria-label="Previous page"><ChevronLeft /></button><button className="page-number">1</button><button disabled aria-label="Next page"><ChevronRight /></button></div></div></section>
        <footer className="page-footer"><span>TNPDCL Renewable Operations Console <i>·</i> Database records</span></footer>
        </>}
      </div>
    </main>
        {activeNav === 'Inactivity Monitoring' && (deactivationSim || deactivationPlant) && <div className="sim-modal-backdrop" role="presentation"><section className="sim-deactivation-modal" role="dialog" aria-modal="true" aria-labelledby="plant-deactivation-title"><div className="sim-modal-header"><span className="sim-modal-icon"><AlertTriangle /></span><button onClick={() => {setPendingDeactivationSimId(null);setPendingPlantDeactivationId(null)}} aria-label="Close deactivation confirmation"><X /></button></div><h2 id="plant-deactivation-title">Confirm SIM deactivation</h2><p className="sim-modal-copy">This action records a lifecycle change for the connection. No telecom connection is disconnected automatically.</p><dl className="sim-deactivation-details"><div><dt>SIM ID</dt><dd>{deactivationSim?.sim ?? 'No inventory SIM link'}</dd></div><div><dt>Plant ID</dt><dd>{deactivationSim?.plant ?? deactivationPlant?.id}</dd></div><div><dt>Last communication</dt><dd>{deactivationSim?.lastCommunication ?? deactivationPlant?.comm}</dd></div><div><dt>Inactive days</dt><dd>{deactivationSim ? daysSinceCommunication(deactivationSim) : deactivationPlant?.nonReportingDays ?? deactivationPlant?.inactive} days</dd></div><div><dt>Reason</dt><dd>{deactivationSim ? 'No successful communication for more than 365 days.' : 'Source reports at least 365 non-reporting days; this is a simulated action and no telecom API is connected.'}</dd></div></dl><div className="sim-modal-actions"><button className="outline-button" onClick={() => {setPendingDeactivationSimId(null);setPendingPlantDeactivationId(null)}}>Cancel</button><button className="sim-confirm-deactivation" onClick={confirmPlantDeactivation}>Confirm Deactivation</button></div></section></div>}
  </div>
}
