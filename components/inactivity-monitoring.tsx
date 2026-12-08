'use client'

import { useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, ChevronDown, CircleHelp, Clock3, Radio, Search, Signal } from 'lucide-react'

type InactiveRecord = Record<string, string> & {
  SECTIONNAME?: string
  SECTIONID?: string
  SUBSTATIONID?: string
  SUBSTATIONNAME?: string
  WEGNAME?: string
  SERVICENO?: string
  METERNO?: string
  SSWEGID?: string
  REPORTING?: string
  NONREPORTING?: string
  NONREPORTINGDAYS?: string
  LASTUPDATEDRTC_ISO?: string
  SIGNAL?: string
  SIGNALSTATUS?: string
  MODEMTYPE?: string
}

type WorkbookPayload = {
  sourceFilename: string
  sourceRecordCount: number
  sourceSnapshotDate: string
  snapshotField: string
  records: InactiveRecord[]
}

type Category = 'Normal' | 'Watch' | 'Warning' | 'Critical' | 'Unknown'
type ReportingStatus = 'Reporting' | 'Non-reporting' | 'Unknown'
type SortKey = 'SECTIONNAME' | 'SUBSTATIONNAME' | 'WEGNAME' | 'SERVICENO' | 'METERNO' | 'SSWEGID' | 'REPORTING' | 'NONREPORTINGDAYS' | 'LASTUPDATEDRTC_ISO' | 'SIGNAL' | 'SIGNALSTATUS' | 'MODEMTYPE'

const categoryOrder: Category[] = ['Normal', 'Watch', 'Warning', 'Critical', 'Unknown']
const categoryColors: Record<Category, string> = {
  Normal: '#2f9e72', Watch: '#4a88b8', Warning: '#d5a13c', Critical: '#d65a52', Unknown: '#aab4be',
}
const reportingOrder: ReportingStatus[] = ['Reporting', 'Non-reporting', 'Unknown']
const reportingColors: Record<ReportingStatus, string> = {
  Reporting: '#3a9d75', 'Non-reporting': '#d65a52', Unknown: '#aab4be',
}

function dayCount(row: InactiveRecord) {
  const raw = String(row.NONREPORTINGDAYS ?? '').trim()
  if (!raw) return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

function categoryFor(row: InactiveRecord): Category {
  const days = dayCount(row)
  if (days === null) return 'Unknown'
  if (days < 90) return 'Normal'
  if (days < 180) return 'Watch'
  if (days < 365) return 'Warning'
  return 'Critical'
}

function reportingFor(row: InactiveRecord): ReportingStatus {
  if (row.REPORTING === '1') return 'Reporting'
  if (row.REPORTING === '0') return 'Non-reporting'
  return 'Unknown'
}

function numberValue(value: string | undefined) {
  if (!value?.trim()) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function formattedTimestamp(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(date) + ' IST'
}

function formattedSnapshot(value?: string) {
  if (!value) return 'Unavailable'
  const date = new Date(`${value}T00:00:00+05:30`)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'long', year: 'numeric',
  }).format(date)
}

function percent(value: number, total: number) {
  return total ? `${(100 * value / total).toFixed(1)}%` : '0.0%'
}

function ringPath(start: number, end: number) {
  const cx = 100, cy = 100, outer = 82, inner = 55
  const point = (radius: number, angle: number) => [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]
  const [sx, sy] = point(outer, start)
  const [ex, ey] = point(outer, end)
  const [ix, iy] = point(inner, end)
  const [isx, isy] = point(inner, start)
  const large = end - start > Math.PI ? 1 : 0
  return `M ${sx} ${sy} A ${outer} ${outer} 0 ${large} 1 ${ex} ${ey} L ${ix} ${iy} A ${inner} ${inner} 0 ${large} 0 ${isx} ${isy} Z`
}

function DonutChart<T extends string>({
  labels, counts, colors, total, selected, onSelect, ariaLabel,
}: {
  labels: T[]
  counts: Record<T, number>
  colors: Record<T, string>
  total: number
  selected: string
  onSelect: (label: T) => void
  ariaLabel: string
}) {
  let cursor = -Math.PI / 2
  const slices = labels.flatMap(label => {
    const value = counts[label] ?? 0
    if (!value || !total) return []
    const start = cursor
    cursor += (value / total) * Math.PI * 2
    const end = cursor
    return [{ label, value, start, end }]
  })

  return <div className="inactive-donut-layout">
    <svg className="inactive-donut" viewBox="0 0 200 200" role="img" aria-label={ariaLabel}>
      <circle cx="100" cy="100" r="82" fill="#eef2f4" />
      {slices.map(slice => <path
        key={slice.label}
        d={ringPath(slice.start, slice.end)}
        fill={colors[slice.label]}
        className={`inactive-donut-slice ${selected === slice.label ? 'is-selected' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`${slice.label}: ${slice.value} records, ${percent(slice.value, total)}`}
        aria-pressed={selected === slice.label}
        onClick={() => onSelect(slice.label)}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(slice.label) } }}
      ><title>{slice.label}: {slice.value.toLocaleString('en-IN')} records ({percent(slice.value, total)}) · select to filter</title></path>)}
      <circle cx="100" cy="100" r="51" fill="#fff" />
      <text x="100" y="95" textAnchor="middle" className="inactive-donut-total">{total.toLocaleString('en-IN')}</text>
      <text x="100" y="113" textAnchor="middle" className="inactive-donut-caption">records</text>
    </svg>
    <div className="inactive-donut-legend">{labels.map(label => <button type="button" key={label} className={`inactive-legend-item ${selected === label ? 'is-selected' : ''}`} onClick={() => onSelect(label)}>
      <i style={{ backgroundColor: colors[label] }} />
      <span>{label}</span>
      <b>{(counts[label] ?? 0).toLocaleString('en-IN')}</b>
      <small>{percent(counts[label] ?? 0, total)}</small>
    </button>)}</div>
  </div>
}

export default function InactivityMonitoring() {
  const [dataset, setDataset] = useState<WorkbookPayload | null>(null)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All categories')
  const [selectedReporting, setSelectedReporting] = useState('All reporting statuses')
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null)
  const [selectedSubstationId, setSelectedSubstationId] = useState<string | null>(null)
  const [sortKey, setSortKey] = useState<SortKey>('NONREPORTINGDAYS')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc')

  useEffect(() => {
    let active = true
    fetch('/data/inactive-airtel-sims.json', { cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error('Could not load the inactive Airtel workbook data.'); return response.json() as Promise<WorkbookPayload> })
      .then(value => { if (active) setDataset(value) })
      .catch(error => { if (active) setLoadError(error instanceof Error ? error.message : 'Could not load the inactive Airtel workbook data.') })
    return () => { active = false }
  }, [])

  const rows = dataset?.records ?? []
  const categoryCounts = useMemo(() => {
    const counts: Record<Category, number> = { Normal: 0, Watch: 0, Warning: 0, Critical: 0, Unknown: 0 }
    rows.forEach(row => { counts[categoryFor(row)] += 1 })
    return counts
  }, [rows])
  const reportingCounts = useMemo(() => {
    const counts: Record<ReportingStatus, number> = { Reporting: 0, 'Non-reporting': 0, Unknown: 0 }
    rows.forEach(row => { counts[reportingFor(row)] += 1 })
    return counts
  }, [rows])
  const nonReportingRanges = useMemo(() => {
    const counts: Record<Category, number> = { Normal: 0, Watch: 0, Warning: 0, Critical: 0, Unknown: 0 }
    rows.filter(row => reportingFor(row) === 'Non-reporting').forEach(row => { counts[categoryFor(row)] += 1 })
    return counts
  }, [rows])
  const statusFlagConflicts = useMemo(() => rows.filter(row =>
    (row.REPORTING === '1' && row.NONREPORTING === '1') || (row.REPORTING === '0' && row.NONREPORTING === '0'),
  ).length, [rows])
  const maxDays = useMemo(() => Math.max(0, ...rows.map(dayCount).filter((value): value is number => value !== null)), [rows])

  const sectionGroups = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; records: InactiveRecord[]; substations: Map<string, { id: string; name: string; records: InactiveRecord[] }> }>()
    rows.forEach(row => {
      const id = String(row.SECTIONID ?? '').trim()
      if (!id) return
      let section = groups.get(id)
      if (!section) {
        section = { id, name: String(row.SECTIONNAME ?? '').trim(), records: [], substations: new Map() }
        groups.set(id, section)
      }
      section.records.push(row)
      const substationId = String(row.SUBSTATIONID ?? '').trim()
      if (!substationId) return
      let substation = section.substations.get(substationId)
      if (!substation) {
        substation = { id: substationId, name: String(row.SUBSTATIONNAME ?? '').trim(), records: [] }
        section.substations.set(substationId, substation)
      }
      substation.records.push(row)
    })
    return [...groups.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
  }, [rows])
  const selectedSection = sectionGroups.find(section => section.id === selectedSectionId) ?? null
  const visibleSubstations = selectedSection ? [...selectedSection.substations.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })) : []
  const selectedSubstation = visibleSubstations.find(substation => substation.id === selectedSubstationId) ?? null

  const filteredRows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return rows.filter(row => {
      const hierarchyMatches = (!selectedSectionId || String(row.SECTIONID ?? '').trim() === selectedSectionId)
        && (!selectedSubstationId || String(row.SUBSTATIONID ?? '').trim() === selectedSubstationId)
      const categoryMatches = selectedCategory === 'All categories' || categoryFor(row) === selectedCategory
      const statusMatches = selectedReporting === 'All reporting statuses' || reportingFor(row) === selectedReporting
      const searchMatches = !needle || [
        row.SECTIONNAME, row.SUBSTATIONNAME, row.WEGNAME, row.SERVICENO,
        row.METERNO, row.SSWEGID, row.REPORTING, row.NONREPORTINGDAYS,
        row.SIGNAL, row.SIGNALSTATUS, row.MODEMTYPE,
      ].some(value => String(value ?? '').toLocaleLowerCase().includes(needle))
      return hierarchyMatches && categoryMatches && statusMatches && searchMatches
    }).sort((left, right) => {
      const a = String(left[sortKey] ?? '')
      const b = String(right[sortKey] ?? '')
      const numeric = sortKey === 'NONREPORTINGDAYS' || sortKey === 'SIGNAL'
      const comparison = numeric
        ? (Number(a) || -Infinity) - (Number(b) || -Infinity)
        : a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
      return sortDirection === 'asc' ? comparison : -comparison
    })
  }, [rows, query, selectedCategory, selectedReporting, selectedSectionId, selectedSubstationId, sortKey, sortDirection])

  function selectCategory(category: Category) {
    setSelectedCategory(current => current === category ? 'All categories' : category)
  }
  function selectReporting(status: ReportingStatus) {
    setSelectedReporting(current => current === status ? 'All reporting statuses' : status)
  }
  function selectNonReportingRange(category: Category) {
    if (selectedCategory === category && selectedReporting === 'Non-reporting') {
      setSelectedCategory('All categories')
      setSelectedReporting('All reporting statuses')
    } else {
      setSelectedCategory(category)
      setSelectedReporting('Non-reporting')
    }
  }
  function sortBy(key: SortKey) {
    if (sortKey === key) setSortDirection(current => current === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDirection(key === 'NONREPORTINGDAYS' ? 'desc' : 'asc') }
  }
  function clearFilters() {
    setQuery('')
    setSelectedCategory('All categories')
    setSelectedReporting('All reporting statuses')
    setSelectedSectionId(null)
    setSelectedSubstationId(null)
  }

  const criticalNonReporting = rows.filter(row => reportingFor(row) === 'Non-reporting' && categoryFor(row) === 'Critical').length
  const kpis = [
    { title: 'TOTAL FILE RECORDS', value: rows.length, icon: Activity, tone: 'blue', caption: 'Rows in uploaded workbook' },
    { title: 'REPORTING', value: reportingCounts.Reporting, icon: Signal, tone: 'green', caption: `${percent(reportingCounts.Reporting, rows.length)} of file records` },
    { title: 'NON-REPORTING', value: reportingCounts['Non-reporting'], icon: Radio, tone: 'red', caption: `${percent(reportingCounts['Non-reporting'], rows.length)} of file records` },
    { title: 'CRITICAL NON-REPORTING', value: criticalNonReporting, icon: AlertTriangle, tone: 'amber', caption: '365 or more days' },
    { title: 'MAX NON-REPORTING DAYS', value: maxDays, icon: Clock3, tone: 'violet', caption: 'Source NONREPORTINGDAYS' },
    { title: 'FLAG CONFLICTS', value: statusFlagConflicts, icon: CircleHelp, tone: 'slate', caption: 'REPORTING / NONREPORTING disagree' },
  ]

  const columns: { key: SortKey; label: string }[] = [
    { key: 'SECTIONNAME', label: 'SECTION' },
    { key: 'SUBSTATIONNAME', label: 'SUBSTATION' },
    { key: 'WEGNAME', label: 'PLANT / WEG' },
    { key: 'SERVICENO', label: 'SERVICE NO.' },
    { key: 'METERNO', label: 'METER NO.' },
    { key: 'SSWEGID', label: 'SSWEG ID' },
    { key: 'REPORTING', label: 'REPORTING STATUS' },
    { key: 'NONREPORTINGDAYS', label: 'NON-REPORTING DAYS' },
    { key: 'LASTUPDATEDRTC_ISO', label: 'LAST COMMUNICATION' },
    { key: 'SIGNAL', label: 'SIGNAL' },
    { key: 'SIGNALSTATUS', label: 'SIGNAL STATUS' },
    { key: 'MODEMTYPE', label: 'MODEM' },
  ]

  return <section className="inactive-monitoring-page" aria-labelledby="inactive-title">
    <div className="page-heading inactive-page-heading">
      <div>
        <div className="page-kicker"><span className="live-dot"/> INACTIVITY MONITORING <span className="kicker-divider">/</span> <span className="demo-label">UPLOADED WORKBOOK</span></div>
        <h1 id="inactive-title">Inactive Airtel Monitoring</h1>
        <p>Inactivity and status values are calculated only from the uploaded workbook; no live telemetry is shown.</p>
      </div>
    </div>
    {loadError && <div className="sim-notice" role="alert">{loadError}</div>}
    {!dataset && !loadError && <div className="sim-connection-panel sim-loading">Loading the uploaded Inactive Airtel workbook…</div>}
    {dataset && <>
      <div className="inactive-source-banner"><div><b>Source file</b><span>{dataset.sourceFilename} · {rows.length.toLocaleString('en-IN')} rows</span></div><div><b>Workbook snapshot</b><span>{formattedSnapshot(dataset.sourceSnapshotDate)} (SYSTEMRTC)</span></div><strong>Historical file data · not live status</strong></div>
      <div className="inactive-kpi-grid">{kpis.map(kpi => <article className="inactive-kpi" key={kpi.title}><span className={`inactive-kpi-icon tone-${kpi.tone}`}><kpi.icon/></span><div><small>{kpi.title}</small><b>{kpi.value.toLocaleString('en-IN')}</b><span>{kpi.caption}</span></div></article>)}</div>
      <div className="inactive-chart-grid">
        <section className="panel inactive-chart-panel"><div className="panel-header"><div><h2>Inactivity category distribution</h2><p>Categories use the source NONREPORTINGDAYS field</p></div><span className="sim-total">{rows.length.toLocaleString('en-IN')} records</span></div>
          <DonutChart labels={categoryOrder} counts={categoryCounts} colors={categoryColors} total={rows.length} selected={selectedCategory} onSelect={selectCategory} ariaLabel="Uploaded records by inactivity category"/>
        </section>
        <section className="panel inactive-chart-panel"><div className="panel-header"><div><h2>Non-reporting by duration</h2><p>REPORTING = 0 · select a range to filter the table</p></div><span className="sim-total">{reportingCounts['Non-reporting'].toLocaleString('en-IN')} records</span></div>
          <div className="inactive-range-bars">{categoryOrder.map(category => {
            const count = nonReportingRanges[category]
            return <button type="button" key={category} className={`inactive-range-row ${selectedCategory === category && selectedReporting === 'Non-reporting' ? 'is-selected' : ''}`} onClick={() => selectNonReportingRange(category)} title={`Filter to ${count} non-reporting records in ${category}`}><span>{category}</span><i><b style={{ width: `${reportingCounts['Non-reporting'] ? count / reportingCounts['Non-reporting'] * 100 : 0}%`, backgroundColor: categoryColors[category] }}/></i><strong>{count.toLocaleString('en-IN')}</strong><small>{percent(count, reportingCounts['Non-reporting'])}</small></button>
          })}</div>
          <div className="inactive-chart-note"><AlertTriangle/><span>Duration bars count rows where the workbook’s REPORTING value is 0.</span></div>
        </section>
        <section className="panel inactive-chart-panel inactive-status-panel"><div className="panel-header"><div><h2>Reporting status distribution</h2><p>Uses actual REPORTING values from the workbook</p></div><span className="sim-total">{rows.length.toLocaleString('en-IN')} records</span></div>
          <DonutChart labels={reportingOrder} counts={reportingCounts} colors={reportingColors} total={rows.length} selected={selectedReporting} onSelect={selectReporting} ariaLabel="Uploaded records by reporting status"/>
          {statusFlagConflicts > 0 && <p className="inactive-flag-note">{statusFlagConflicts.toLocaleString('en-IN')} rows have inconsistent REPORTING and NONREPORTING flags. Charts and status filters use REPORTING.</p>}
        </section>
      </div>
      <section className="panel inactive-hierarchy-panel">
        <div className="panel-header"><div><h2>Section and substation drill-down</h2><p>Section and substation relationships are read directly from this workbook’s SECTIONID, SUBSTATIONID and source records.</p></div><span className="sim-total">{sectionGroups.length} sections · {new Set(rows.map(row => String(row.SUBSTATIONID ?? '').trim()).filter(Boolean)).size} substations</span></div>
        <div className="inactive-hierarchy-nav">
          <div className="inactive-hierarchy-crumbs"><button type="button" className={!selectedSectionId ? 'is-current' : ''} onClick={() => { setSelectedSectionId(null); setSelectedSubstationId(null) }}>All sections</button>{selectedSection && <><span>›</span><button type="button" className={!selectedSubstationId ? 'is-current' : ''} onClick={() => setSelectedSubstationId(null)}>Section {selectedSection.id} · {selectedSection.name}</button></>}{selectedSubstation && <><span>›</span><b>Substation {selectedSubstation.id} · {selectedSubstation.name || 'Name unavailable'}</b></>}</div>
          {(selectedSectionId || selectedSubstationId) && <button type="button" className="inactive-clear-button" onClick={() => { if (selectedSubstationId) setSelectedSubstationId(null); else setSelectedSectionId(null) }}>{selectedSubstationId ? 'Back to substations' : 'Back to all sections'}</button>}
        </div>
        {!selectedSection && <div className="inactive-hierarchy-grid">{sectionGroups.map(section => <button type="button" key={section.id} className={`inactive-hierarchy-card ${selectedSectionId === section.id ? 'is-selected' : ''}`} onClick={() => { setSelectedSectionId(section.id); setSelectedSubstationId(null) }}><span className="inactive-hierarchy-card-top"><small>SECTION ID</small><b>{section.id}</b></span><strong>{section.name || 'Section name unavailable'}</strong><span className="inactive-hierarchy-card-stats"><span><b>{section.records.length.toLocaleString('en-IN')}</b> records</span><span><b>{section.substations.size.toLocaleString('en-IN')}</b> substations</span></span></button>)}</div>}
        {selectedSection && !selectedSubstation && <><div className="inactive-hierarchy-caption"><b>Section {selectedSection.id} · {selectedSection.name}</b><span>{selectedSection.records.length.toLocaleString('en-IN')} source records · {visibleSubstations.length} substations</span></div><div className="inactive-hierarchy-grid">{visibleSubstations.map(substation => <button type="button" key={substation.id} className={`inactive-hierarchy-card inactive-substation-card ${selectedSubstationId === substation.id ? 'is-selected' : ''}`} onClick={() => setSelectedSubstationId(substation.id)}><span className="inactive-hierarchy-card-top"><small>SUBSTATION ID</small><b>{substation.id}</b></span><strong>{substation.name || 'Substation name unavailable'}</strong><span className="inactive-hierarchy-card-stats"><span><b>{substation.records.length.toLocaleString('en-IN')}</b> records</span><span>{substation.records.filter(row => !String(row.SERVICENO ?? '').trim() || !String(row.METERNO ?? '').trim()).length} missing service/meter</span></span></button>)}</div></>}
        {selectedSubstation && <div className="inactive-hierarchy-caption"><b>Substation {selectedSubstation.id} · {selectedSubstation.name || 'Name unavailable'}</b><span>{selectedSubstation.records.length.toLocaleString('en-IN')} matching source records · detail table below</span></div>}
      </section>
      <section className="panel inactive-records-panel">
        <div className="panel-header"><div><h2>{selectedSubstation ? `Records · Substation ${selectedSubstation.id}` : selectedSection ? `Records · Section ${selectedSection.id}` : 'Uploaded inactive workbook records'}</h2><p>Search and sort plant identifiers, reporting status, last updated timestamp, and signal fields.</p></div><span className="sim-total">{filteredRows.length.toLocaleString('en-IN')} / {rows.length.toLocaleString('en-IN')} rows</span></div>
        <div className="inactive-table-filters"><label className="inactive-search"><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search section, substation, plant, service, meter…" aria-label="Search inactive workbook rows"/></label><label><span>Inactivity</span><select value={selectedCategory} onChange={event => setSelectedCategory(event.target.value)}><option>All categories</option>{categoryOrder.map(category => <option key={category}>{category}</option>)}</select><ChevronDown/></label><label><span>Reporting</span><select value={selectedReporting} onChange={event => setSelectedReporting(event.target.value)}><option>All reporting statuses</option>{reportingOrder.map(status => <option key={status}>{status}</option>)}</select><ChevronDown/></label><button className="inactive-clear-button" type="button" onClick={clearFilters}>Clear filters</button></div>
        <div className="inactive-table-scroll"><table className="inactive-records-table"><thead><tr>{columns.map(column => <th key={column.key}><button type="button" onClick={() => sortBy(column.key)}>{column.label}{sortKey === column.key ? <small>{sortDirection === 'asc' ? ' ↑' : ' ↓'}</small> : null}</button></th>)}</tr></thead><tbody>{filteredRows.length ? filteredRows.map((row, index) => <tr key={`${row.SSWEGID || 'record'}-${index}`}><td>{row.SECTIONNAME || '—'}</td><td>{row.SUBSTATIONNAME || '—'}</td><td>{row.WEGNAME || '—'}</td><td>{row.SERVICENO || '—'}</td><td>{row.METERNO || '—'}</td><td>{row.SSWEGID || '—'}</td><td><span className={`inactive-report-status report-${reportingFor(row).toLowerCase().replace('-', '')}`}><i/>{reportingFor(row)}</span></td><td>{dayCount(row) === null ? '—' : `${dayCount(row)} days`}</td><td>{formattedTimestamp(row.LASTUPDATEDRTC_ISO)}</td><td>{row.SIGNAL || '—'}</td><td><span className={`inactive-signal-status ${/good|normal/i.test(row.SIGNALSTATUS ?? '') ? 'signal-good' : /weak/i.test(row.SIGNALSTATUS ?? '') ? 'signal-weak' : /no signal/i.test(row.SIGNALSTATUS ?? '') ? 'signal-none' : ''}`}><Signal/>{row.SIGNALSTATUS || 'Unknown'}</span></td><td>{row.MODEMTYPE || '—'}</td></tr>) : <tr><td colSpan={columns.length} className="inactive-empty-row">No workbook records match the current search and filters.</td></tr>}</tbody></table></div>
        <div className="inactive-table-footer"><span>Showing <b>{filteredRows.length.toLocaleString('en-IN')}</b> of <b>{rows.length.toLocaleString('en-IN')}</b> workbook rows · sorted by {columns.find(column => column.key === sortKey)?.label} ({sortDirection})</span><span>{dataset.sourceFilename} · snapshot {formattedSnapshot(dataset.sourceSnapshotDate)}</span></div>
      </section>
    </>}
  </section>
}
