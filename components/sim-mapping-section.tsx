'use client'

import { useMemo, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import source from '@/public/data/airtel-sim-ip-merged.json'

type MappingRecord = Record<string, string>
const records = source.records as MappingRecord[]
const sectionReference = [
  { id: '1', name: 'TIN NCES@ TIN MRT' },
  { id: '2', name: 'UDT NCES@ UDT MRT' },
  { id: '3', name: 'TIN NCES@ MPDL MRT' },
  { id: '5', name: 'SRW NCES@ SR MRT' },
  { id: '10', name: 'THERMALPOWER' },
  { id: '13', name: 'TIN SOLAR' },
  { id: '14', name: 'UDT SOLAR' },
  { id: '18', name: 'CHN SOLAR' },
  { id: '22', name: 'BIOMASS' },
  { id: '24', name: 'UDT SOLAR SS END' },
  { id: '29', name: 'TIN SOLAR SS END' },
  { id: '31', name: 'UDT SOLAR Check Meter' },
  { id: '32', name: 'TIN SOLAR Check Meter' },
  { id: '34', name: 'TIN NCES@ TIN MRT Check' },
] as const
const mappedFields = ['SECTIONNAME', 'SUBSTATIONNAME', 'WEGNAME', 'SERVICENO', 'METERNO', 'SSWEGID'] as const
const fieldLabels: Record<string, string> = {
  MOBILE_NUMBER: 'Mobile Number', SIM_IMSI: 'IMSI', 'IP_ADDRESS1 (SIM IP)': 'SIM IP Address',
  BASKET_NAME: 'Basket Name', ACTIVATION_DATE: 'Activation Date', ONBOARDING_DATE: 'Onboarding Date',
  SECTIONNAME: 'Section Name', SUBSTATIONNAME: 'Substation Name', WEGNAME: 'WEG Name',
  SERVICENO: 'Service Number', METERNO: 'Meter Number', SSWEGID: 'SSWEGID',
}
const tableFields = ['MOBILE_NUMBER', 'SIM_IMSI', 'IP_ADDRESS1 (SIM IP)', 'BASKET_NAME', 'ACTIVATION_DATE', 'SECTIONNAME', 'SUBSTATIONNAME', 'WEGNAME', 'SERVICENO', 'METERNO', 'SSWEGID']
const allFields = Object.keys(records[0] ?? {})
const blank = (value: unknown) => String(value ?? '').trim() === ''
const normalizeName = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
const sectionIdByName = new Map(sectionReference.map(section => [normalizeName(section.name), section.id]))
const sectionNameFor = (row: MappingRecord) => String(row.SECTIONNAME ?? '').trim()
const sectionIdFor = (row: MappingRecord) => sectionIdByName.get(normalizeName(sectionNameFor(row))) ?? ''
const missingFieldsFor = (row: MappingRecord) => mappedFields.filter(field => blank(row[field]))
const isMapped = (row: MappingRecord) => missingFieldsFor(row).length === 0
const displayValue = (value: unknown) => blank(value) ? 'Not Mapped' : String(value).trim()

export default function SimMappingSection() {
  const [sectionId, setSectionId] = useState('')
  const [substationId, setSubstationId] = useState('')
  const [substationName, setSubstationName] = useState('')
  const [mappingStatus, setMappingStatus] = useState('All records')
  const [missingType, setMissingType] = useState('Any missing information')
  const [query, setQuery] = useState('')
  const [sortField, setSortField] = useState('SECTIONNAME')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [page, setPage] = useState(0)
  const [detail, setDetail] = useState<MappingRecord | null>(null)
  const pageSize = 50

  const hierarchyRows = useMemo(() => records.filter(row => {
    if (sectionId && sectionId !== 'unassigned' && sectionIdFor(row) !== sectionId) return false
    if (sectionId === 'unassigned' && sectionIdFor(row)) return false
    if (substationName && row.SUBSTATIONNAME !== substationName) return false
    return true
  }), [sectionId, substationName])
  const baseRows = useMemo(() => substationId ? hierarchyRows.filter(row => row.SSWEGID === substationId) : hierarchyRows, [hierarchyRows, substationId])

  const filteredRows = useMemo(() => baseRows.filter(row => {
    const mapped = isMapped(row)
    if (mappingStatus === 'Mapped' && !mapped) return false
    if (mappingStatus === 'Unmapped' && mapped) return false
    if (missingType !== 'Any missing information' && !missingFieldsFor(row).includes(missingType as typeof mappedFields[number])) return false
    if (query.trim()) {
      const needle = query.trim().toLocaleLowerCase()
      if (!Object.values(row).some(value => String(value ?? '').toLocaleLowerCase().includes(needle))) return false
    }
    return true
  }), [baseRows, mappingStatus, missingType, query])

  const sectionGroups = useMemo(() => sectionReference.map(section => {
    // Keep the reference counts anchored to the complete imported file. They
    // must remain stable while the user drills into one section.
    const sectionRows = records.filter(row => sectionIdFor(row) === section.id)
    return {
      ...section,
      records: sectionRows.length,
      substations: new Set(sectionRows.map(row => String(row.SUBSTATIONNAME ?? '').trim()).filter(Boolean)).size,
    }
  }), [])
  const substationGroups = useMemo(() => {
    const groups = new Map<string, { name: string; rows: MappingRecord[]; ids: Set<string> }>()
    hierarchyRows.forEach(row => {
      const name = String(row.SUBSTATIONNAME ?? '').trim()
      if (!name) return
      const group = groups.get(name) ?? { name, rows: [], ids: new Set<string>() }
      group.rows.push(row)
      if (!blank(row.SSWEGID)) group.ids.add(String(row.SSWEGID).trim())
      groups.set(name, group)
    })
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [hierarchyRows])
  const sswegIds = useMemo(() => [...new Set(hierarchyRows.map(row => String(row.SSWEGID ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [hierarchyRows])
  const unassignedSectionCount = records.filter(row => !sectionIdFor(row) && !blank(row.SECTIONNAME)).length
  const selectedSubstation = substationGroups.find(group => group.name === substationName) ?? null

  const sortedRows = useMemo(() => [...filteredRows].sort((a, b) => {
    const left = String(a[sortField] ?? '').trim()
    const right = String(b[sortField] ?? '').trim()
    const result = left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
    return result * (sortDirection === 'asc' ? 1 : -1)
  }), [filteredRows, sortField, sortDirection])
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize))
  const pageRows = sortedRows.slice(page * pageSize, (page + 1) * pageSize)

  function updateFilter(setter: (value: string) => void, value: string) {
    setter(value)
    setPage(0)
  }
  function toggleSort(field: string) {
    setSortDirection(current => sortField === field && current === 'asc' ? 'desc' : 'asc')
    setSortField(field)
    setPage(0)
  }

  return <section className="sim-map-section" aria-labelledby="sim-map-title">
    <section className="sim-map-hierarchy">
      <div className="sim-map-subheading"><div><h3 id="sim-map-title">Section ID → Substation → service and meter</h3><p>Section IDs come from the 14-section reference and are matched by exact section name after case and whitespace normalization. The workbook has no separate SUBSTATIONID field; SSWEGID stays identified as its own source identifier.</p></div><span>{sectionGroups.length} reference sections</span></div>
      <div className="inactive-hierarchy-nav sim-map-hierarchy-nav">
        <div className="inactive-hierarchy-crumbs">
          <button type="button" className={!sectionId ? 'is-current' : ''} onClick={() => { updateFilter(setSectionId, ''); setSubstationName(''); setSubstationId('') }}>All sections</button>
          {sectionId && <><span>›</span><button type="button" className={!substationName ? 'is-current' : ''} onClick={() => { setSubstationName(''); setSubstationId('') }}>Section {sectionId} · {sectionReference.find(section => section.id === sectionId)?.name}</button></>}
          {selectedSubstation && <><span>›</span><b>{selectedSubstation.name}</b></>}
        </div>
        {(sectionId || substationName) && <button type="button" className="inactive-clear-button" onClick={() => { if (substationName) { setSubstationName(''); setSubstationId('') } else updateFilter(setSectionId, '') }}>{substationName ? 'Back to substations' : 'Back to all sections'}</button>}
      </div>
      {!sectionId && <>
        <div className="sim-map-section-grid">{sectionGroups.map(section => <button type="button" key={section.id} className="sim-map-section-card inactive-hierarchy-card" onClick={() => { updateFilter(setSectionId, section.id); setSubstationName(''); setSubstationId('') }}><span><small>SECTION ID</small><b>{section.id}</b></span><strong>{section.name}</strong><span className="sim-map-section-stats"><b>{section.records.toLocaleString('en-IN')}</b> records <b>{section.substations.toLocaleString('en-IN')}</b> substations</span></button>)}</div>
        <div className="sim-map-unassigned-note"><b>{unassignedSectionCount.toLocaleString('en-IN')} rows</b> have a section name that is not an exact match to the 14-section reference. No Section ID is assigned to them.</div>
      </>}
      {sectionId && <>
        {!substationName && <div className="inactive-hierarchy-caption sim-map-hierarchy-caption"><b>Section {sectionId} · {sectionReference.find(section => section.id === sectionId)?.name}</b><span>{sectionGroups.find(section => section.id === sectionId)?.records.toLocaleString('en-IN')} source records · {substationGroups.length} substations</span></div>}
        {!substationName && <div className="sim-map-substation-grid inactive-hierarchy-grid">{substationGroups.map(group => <button type="button" key={group.name} className="sim-map-substation-card inactive-hierarchy-card inactive-substation-card" onClick={() => { updateFilter(setSubstationName, group.name); setSubstationId('') }}><span className="inactive-hierarchy-card-top"><small>SUBSTATION</small><b>{group.ids.size.toLocaleString('en-IN')} IDs</b></span><strong>{group.name}</strong><span className="inactive-hierarchy-card-stats"><span><b>{group.rows.length.toLocaleString('en-IN')}</b> records</span><span>{group.ids.size.toLocaleString('en-IN')} SSWEGID values</span></span></button>)}</div>}
        {selectedSubstation && <div className="inactive-hierarchy-caption sim-map-hierarchy-caption"><b>{selectedSubstation.name}</b><span>{selectedSubstation.rows.length.toLocaleString('en-IN')} matching source records · detail table below</span></div>}
      </>}
    </section>

    <section className="sim-map-table-panel">
      <div className="sim-map-table-heading"><div><h3>SIM and plant mapping records</h3><p>Blank values display as “Not Mapped”. Click any row to inspect every source field.</p></div><strong>{filteredRows.length.toLocaleString('en-IN')} matching records</strong></div>
      <div className="sim-map-filters">
        <label className="sim-map-search"><Search/><input value={query} onChange={event => updateFilter(setQuery, event.target.value)} placeholder="Search SIM, service, meter, plant…" aria-label="Search SIM mapping records"/></label>
        <label><span>Section ID</span><span className="sim-map-select-wrap"><select value={sectionId} onChange={event => { updateFilter(setSectionId, event.target.value); setSubstationName(''); setSubstationId('') }}><option value="">All sections</option>{sectionGroups.map(item => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}<option value="unassigned">Unassigned section reference</option></select><ChevronDown/></span></label>
        <label><span>Substation ID (SSWEGID)</span><span className="sim-map-select-wrap"><select value={substationId} onChange={event => { updateFilter(setSubstationId, event.target.value); setSubstationName('') }}><option value="">All IDs</option>{sswegIds.map(id => <option key={id} value={id}>{id}</option>)}</select><ChevronDown/></span></label>
        <label><span>Mapping status</span><span className="sim-map-select-wrap"><select value={mappingStatus} onChange={event => updateFilter(setMappingStatus, event.target.value)}><option>All records</option><option>Mapped</option><option>Unmapped</option></select><ChevronDown/></span></label>
        <label><span>Missing information</span><span className="sim-map-select-wrap"><select value={missingType} onChange={event => updateFilter(setMissingType, event.target.value)}><option>Any missing information</option>{mappedFields.map(field => <option key={field} value={field}>{fieldLabels[field]}</option>)}</select><ChevronDown/></span></label>
        <button type="button" className="sim-map-clear" onClick={() => { setSectionId(''); setSubstationId(''); setSubstationName(''); setMappingStatus('All records'); setMissingType('Any missing information'); setQuery(''); setPage(0) }}>Clear filters</button>
      </div>
      <div className="sim-map-table-scroll"><table className="sim-map-table"><thead><tr>{tableFields.map(field => <th key={field}><button type="button" onClick={() => toggleSort(field)}>{fieldLabels[field]}{sortField === field ? (sortDirection === 'asc' ? ' ↑' : ' ↓') : ''}</button></th>)}<th>Mapping Status</th><th>Details</th></tr></thead><tbody>{pageRows.map((row, index) => <tr key={`${row.SIM_IMSI}-${index}`} onClick={() => setDetail(row)} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') setDetail(row) }}>{tableFields.map(field => <td key={field}>{displayValue(row[field])}</td>)}<td><span className={`sim-map-status ${isMapped(row) ? 'is-mapped' : 'is-unmapped'}`}>{isMapped(row) ? 'Mapped' : `Not Mapped · ${missingFieldsFor(row).length} fields`}</span></td><td><button type="button" onClick={event => { event.stopPropagation(); setDetail(row) }}>View</button></td></tr>)}{pageRows.length === 0 && <tr><td colSpan={tableFields.length + 2} className="sim-map-empty">No rows match these filters.</td></tr>}</tbody></table></div>
      <div className="sim-map-table-footer"><span>Showing {filteredRows.length ? (page * pageSize + 1).toLocaleString('en-IN') : 0}–{Math.min((page + 1) * pageSize, sortedRows.length).toLocaleString('en-IN')} of {sortedRows.length.toLocaleString('en-IN')}</span><div><button type="button" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronLeft/>Previous</button><span>Page {page + 1} of {pageCount}</span><button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(value => Math.min(pageCount - 1, value + 1))}>Next<ChevronRight/></button></div></div>
    </section>

    {detail && <div className="sim-map-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setDetail(null) }}><section className="sim-map-detail-modal" role="dialog" aria-modal="true" aria-labelledby="sim-map-detail-title"><div className="sim-map-modal-head"><div><span>WORKBOOK RECORD</span><h3 id="sim-map-detail-title">SIM and plant details</h3></div><button type="button" aria-label="Close details" onClick={() => setDetail(null)}><X/></button></div><dl>{allFields.map(field => <div key={field}><dt>{fieldLabels[field] ?? field}</dt><dd>{displayValue(detail[field])}</dd></div>)}<div><dt>Section ID reference</dt><dd>{sectionIdFor(detail) || 'Not Mapped'}</dd></div><div><dt>Mapping status</dt><dd>{isMapped(detail) ? 'Mapped' : `Not Mapped · ${missingFieldsFor(detail).map(field => fieldLabels[field]).join(', ')}`}</dd></div></dl><p>Source: {source.sourceFilename} · {source.sourceSheet}</p><button type="button" onClick={() => setDetail(null)}>Close details</button></section></div>}
  </section>
}
