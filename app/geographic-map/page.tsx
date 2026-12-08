'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Activity, AlertTriangle, Bell, ChevronRight, CircleHelp, Clock3, Download, Gauge, Map as MapIcon, Menu, Minus, Plus, Radio, Sun, Wind, X } from 'lucide-react'
import { useOperationsData } from '@/components/operations-data'
import { downloadReport } from '@/lib/reporting'

type Metric = 'Installed Capacity' | 'Communication Health' | 'Non-reporting records' | 'Weak-signal records'
type GeoFeature = { type: 'Feature'; properties: Record<string, string | number>; geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] } }
type GeoData = { type: 'FeatureCollection'; features: GeoFeature[] }
const metrics: Metric[] = ['Installed Capacity', 'Communication Health', 'Non-reporting records', 'Weak-signal records']
const districtNames = ['Ariyalur','Chengalpattu','Chennai','Coimbatore','Cuddalore','Dharmapuri','Dindigul','Erode','Kallakurichi','Kancheepuram','Kanniyakumari','Karur','Krishnagiri','Madurai','Mayiladuthurai','Nagapattinam','Namakkal','Perambalur','Pudukkottai','Ramanathapuram','Ranipet','Salem','Sivaganga','Tenkasi','Thanjavur','Theni','Thoothukudi','Tiruchirappalli','Tirunelveli','Tirupathur','Tiruppur','Tiruvallur','Tiruvannamalai','Tiruvarur','Vellore','Viluppuram','Virudhunagar','The Nilgiris']
const aliases: Record<string, string> = { 'Kanniyakumari':'Kanniyakumari', 'Kanyakumari':'Kanniyakumari', 'Nilgiris':'The Nilgiris', 'The Nilgiris':'The Nilgiris', 'Tiruppur':'Tiruppur', 'Tirupur':'Tiruppur', 'Tirunelveli':'Tirunelveli', 'Tiruvallur':'Tiruvallur', 'Thiruvallur':'Tiruvallur', 'Kancheepuram':'Kancheepuram', 'Kanchipuram':'Kancheepuram', 'Thoothukudi':'Thoothukudi', 'Tuticorin':'Thoothukudi', 'Villupuram':'Viluppuram', 'Thiruvarur':'Tiruvarur' }
const colors = { green: '#55ad80', yellow: '#dfb64d', orange: '#e68c47', red: '#d75b58' }
const normalize = (name: string) => aliases[name] ?? districtNames.find(item => item.toLowerCase() === name.toLowerCase())
const getFeatureName = (feature: GeoFeature) => String(feature.properties.district ?? feature.properties.DISTRICT ?? feature.properties.District ?? feature.properties.dtname ?? feature.properties.NAME_2 ?? feature.properties.name ?? '')
function fmt(value: number, digits = 1) { return value.toLocaleString('en-IN', { maximumFractionDigits: digits }) }

export default function GeographicMapPage() {
  const { plants: operationalPlants, communicationSummary } = useOperationsData()
  const [geo, setGeo] = useState<GeoData | null>(null)
  const [geoError, setGeoError] = useState(false)
  const [metric, setMetric] = useState<Metric>('Installed Capacity')
  const [selectedName, setSelectedName] = useState('Coimbatore')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const dragOrigin = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [reportGenerated, setReportGenerated] = useState(false)
  useEffect(() => {
    let active = true
    fetch('/tamil-nadu-districts.geojson')
      .then(response => { if (!response.ok) throw new Error('Boundary service unavailable'); return response.json() as Promise<GeoData> })
      .then(data => { if (active) setGeo(data) })
      .catch(() => { if (active) setGeoError(true) })
    return () => { active = false }
  }, [])
  const districts = useMemo(() => districtNames.map((name) => {
    const plants = operationalPlants.filter(plant => plant.district === name)
    const capacity = plants.reduce((sum, plant) => sum + (Number.parseFloat(String(plant.installedMw ?? '').replace(/[^\d.]/g, '')) || 0), 0)
    const reportedMw = plants.reduce((sum, plant) => sum + (Number.parseFloat(String(plant.reportedMw ?? '').replace(/[^\d.\-]/g, '')) || 0), 0)
    const offlinePlants = plants.filter(plant => plant.communicationHealth === 'non_reporting').length
    const weakSignal = plants.filter(plant => plant.communicationHealth === 'reporting_weak_signal').length
    const commInactive = plants.filter(plant => Number(plant.nonReportingDays) >= 90).length
    return { name, plants, capacity, reportedMw, offlinePlants, weakSignal, commInactive,
      criticalAlerts: offlinePlants, operational: plants.filter(plant => plant.communicationHealth === 'reporting_healthy').length }
  }), [operationalPlants])
  const selected = districts.find(district => district.name === selectedName) ?? districts[0]
  const mappedCount = operationalPlants.filter(plant => !!plant.district).length
  const unmappedCount = Math.max(0, communicationSummary.currentAssetCount - mappedCount)
  const generateReport = () => {
    const totals = districts.reduce((sum, district) => ({
      records: sum.records + district.plants.length,
      nonReporting: sum.nonReporting + district.offlinePlants,
      weakSignal: sum.weakSignal + district.weakSignal,
      capacity: sum.capacity + district.capacity,
      operational: sum.operational + district.operational,
      commInactive: sum.commInactive + district.commInactive,
      criticalAlerts: sum.criticalAlerts + district.criticalAlerts,
    }), { records: 0, nonReporting: 0, weakSignal: 0, capacity: 0, operational: 0, commInactive: 0, criticalAlerts: 0 })
    const rows = [
      ['District', 'Communication records', 'Installed capacity (MW)', 'Reported power (MW)', 'Reporting', 'Non-reporting', 'Weak signal', '90+ days inactive'],
      ...districts.map(district => [district.name, district.plants.length, fmt(district.capacity), fmt(district.reportedMw), district.operational, district.offlinePlants, district.weakSignal, district.commInactive]),
      ['STATE TOTAL', totals.records, fmt(totals.capacity), '—', totals.operational, totals.nonReporting, totals.weakSignal, totals.commInactive],
    ]
    downloadReport(rows, 'pdf', 'tnpdcl-geographic-map-report')
    setReportGenerated(true)
  }
  const values = districts.map(d => metric === 'Installed Capacity' ? d.capacity : metric === 'Communication Health' ? (d.operational / Math.max(1, d.plants.length)) * 100 : metric === 'Non-reporting records' ? d.offlinePlants : d.weakSignal)
  const min = Math.min(...values), max = Math.max(...values)
  const colorFor = (name: string) => {
    const districtIndex = districts.findIndex(d => d.name === name)
    if (districtIndex < 0 || districts[districtIndex].plants.length === 0) return '#d8dee5'
    const value = values[Math.max(0, districtIndex)]
    const t = (value - min) / Math.max(.001, max - min)
    return t > .75 ? colors.green : t > .5 ? colors.yellow : t > .25 ? colors.orange : colors.red
  }
  const geometryFeatures = geo?.features.flatMap(feature => {
    const canonical = normalize(getFeatureName(feature))
    if (!canonical) return []
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates as number[][][]] : feature.geometry.coordinates as number[][][][]
    return [{ name: canonical, rings: polygons.map(polygon => polygon[0]) }]
  }) ?? []
  const projected = useMemo(() => {
    const all = geometryFeatures.flatMap(feature => feature.rings.flat())
    if (!all.length) return []
    const bounds = all.reduce((current, point) => ({
      minX: Math.min(current.minX, point[0]), maxX: Math.max(current.maxX, point[0]),
      minY: Math.min(current.minY, point[1]), maxY: Math.max(current.maxY, point[1]),
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
    const { minX, maxX, minY, maxY } = bounds
    const width = maxX - minX, height = maxY - minY
    const scale = Math.min(760 / width, 650 / height)
    const offsetX = (800 - width * scale) / 2, offsetY = (690 - height * scale) / 2
    return geometryFeatures.map(feature => ({ ...feature, paths: feature.rings.map(ring => ring.map(([x, y]) => `${offsetX + (x - minX) * scale},${690 - offsetY - (y - minY) * scale}`).join(' ')) }))
  }, [geo])
  const metricUnit = metric === 'Installed Capacity' ? ' MW' : metric === 'Communication Health' ? '%' : ' records'
  const pathFor = (name: string, points: string, key: string) => <polygon key={key} points={points} fill={colorFor(name)} className={`geo-district-shape ${selectedName === name ? 'geo-selected' : ''}`} onClick={() => setSelectedName(name)} onMouseEnter={() => setSelectedName(name)} role="button" tabIndex={0} aria-label={`${name}, ${metric} ${fmt(values[districtNames.indexOf(name)])}`} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') setSelectedName(name) }}><title>{name} · {metric}: {fmt(values[districtNames.indexOf(name)])}{metricUnit}</title></polygon>

  return <div className="app-shell geographic-page">
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}><div className="brand"><div className="brand-mark"><span>TN</span><i><Sun /></i></div><div className="brand-title">TNPDCL<span>Renewable Operations</span></div><button className="close-nav" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X /></button></div><div className="workspace-label">OPERATIONS CONSOLE</div><nav className="main-nav" aria-label="Main navigation"><Link className="nav-item" href="/"><Activity /><span>Operations Dashboard</span></Link><Link className="nav-item nav-active" href="/geographic-map"><MapIcon /><span>Geographic Map</span></Link><Link className="nav-item" href="/"><Clock3 /><span>Inactivity Monitoring</span></Link><Link className="nav-item" href="/"><Radio /><span>SIM Management</span></Link></nav><div className="sidebar-bottom"><div className="system-status"><span className="pulse"/><span>Database source</span><strong>Polling</strong></div><div className="user-profile"><div className="user-avatar">HQ</div><div className="user-info"><b>Headquarters Admin</b><span>State Operations</span></div></div></div></aside>
    {mobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="Close menu" />}
    <main className="main-area"><header className="topbar"><button className="mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu /></button><div className="breadcrumb">TNPDCL <ChevronRight /> <strong>Geographic Map</strong></div><div className="top-actions"><button className="icon-button" aria-label="Help"><CircleHelp /></button><button className="icon-button" aria-label="Notifications"><Bell /></button><div className="top-avatar">HQ</div></div></header>
      <div className="content-area geographic-content"><div className="page-heading"><div><div className="page-kicker"><span className="live-dot"/> DISTRICT OPERATIONS <span className="kicker-divider">/</span> <span className="demo-label">BACKEND DATABASE</span></div><h1>Geographic Map</h1><p>District values use confirmed substation mappings; records needing review stay outside district totals.</p></div><div className="heading-actions"><button className="outline-button" onClick={generateReport}><Download /> Generate PDF report</button>{reportGenerated && <span className="geo-report-status" role="status">PDF report downloaded</span>}</div></div>
        <div className="geo-demo-note"><AlertTriangle /><span><b>{fmt(unmappedCount, 0)} communication records remain outside district totals.</b> Their source substations are unverified or unmatched in the mapping workbook. They are listed in Unverified Substations and can be reviewed by an authorized user.</span></div>
        <div className="geo-layout"><section className="panel geo-map-panel"><div className="geo-panel-head"><div><h2>Tamil Nadu district performance</h2><p>{districtNames.length} district boundaries · confirmed mapping records only</p></div><label className="geo-metric-select"><span>MAP METRIC</span><select value={metric} onChange={event => setMetric(event.target.value as Metric)}>{metrics.map(item => <option key={item}>{item}</option>)}</select></label></div>
          <div className="geo-map-stage">{geo ? <svg className="geo-svg" viewBox="0 0 800 690" role="img" aria-label={`Tamil Nadu district map colored by ${metric}`} onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); dragOrigin.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y } }} onPointerMove={event => { if (dragOrigin.current) { const rect = event.currentTarget.getBoundingClientRect(); const scaleX = 800 / rect.width; const scaleY = 690 / rect.height; setPan({ x: dragOrigin.current.panX + (event.clientX - dragOrigin.current.x) * scaleX, y: dragOrigin.current.panY + (event.clientY - dragOrigin.current.y) * scaleY }) } }} onPointerUp={() => { dragOrigin.current = null }} onPointerCancel={() => { dragOrigin.current = null }}><g transform={`translate(${400 * (1 - zoom) + pan.x},${345 * (1 - zoom) + pan.y}) scale(${zoom})`}>{projected.map(feature => feature.paths.map((points, index) => pathFor(feature.name, points, `${feature.name}-${index}`)))}</g></svg> : <div className="geo-map-loading" role="status">{geoError ? <><MapIcon /><b>District boundary map unavailable</b><span>The boundary dataset could not be loaded. Check network access and reload this page.</span></> : <><span className="geo-spinner"/><b>Loading Tamil Nadu district boundaries…</b></>}</div>}
            <div className="geo-zoom-controls"><button onClick={() => setZoom(value => Math.min(2.4, value + .2))} aria-label="Zoom in"><Plus /></button><button onClick={() => setZoom(value => Math.max(.8, value - .2))} aria-label="Zoom out"><Minus /></button><button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }} aria-label="Reset zoom and position">1:1</button></div>
          </div><div className="geo-legend"><span className="geo-legend-title">{metric}</span><span><i style={{background:'#d8dee5'}}/>No mapped data</span><span><i style={{background:colors.orange}}/>Lower</span><span><i style={{background:colors.green}}/>Higher</span><small>Colors rank districts that have database records.</small></div>
          <div className="geo-map-footer"><span><MapIcon /> Boundaries: Tamil Nadu districts GeoJSON</span><span>District polygons are interactive · hover for name · select for details</span></div>
        </section>
        <aside className="panel geo-detail-panel"><div className="geo-detail-eyebrow">SELECTED DISTRICT</div><h2>{selected.name}</h2><div className="geo-status"><i style={{background:colorFor(selected.name)}}/>{selected.plants.length ? `${selected.operational} reporting healthy` : 'No district-mapped records'}<span>{selected.plants.length} database records</span></div>
          <div className="geo-metric-grid"><div><span>Communication records</span><b><Radio />{fmt(selected.plants.length,0)}</b></div><div><span>Installed capacity</span><b><Gauge />{fmt(selected.capacity)} <small>MW</small></b></div><div><span>Reported power</span><b><Activity />{fmt(selected.reportedMw)} <small>MW</small></b></div><div><span>Reporting healthy</span><b><Activity />{fmt(selected.operational,0)}</b></div><div><span>Non-reporting</span><b><Activity />{fmt(selected.offlinePlants,0)}</b></div><div><span>Weak signal</span><b><Activity />{fmt(selected.weakSignal,0)}</b></div></div>
          <div className="geo-compare"><div className="geo-section-title">Communication assets <span>latest observations</span></div><div className="geo-compare-row"><span>Current assets</span><b>{fmt(communicationSummary.currentAssetCount,0)}</b></div><div className="geo-compare-track"><i style={{width:`${100 * selected.plants.length / Math.max(1, communicationSummary.currentAssetCount)}%`}}/></div><div className="geo-compare-row"><span>Unmapped assets</span><b>{fmt(unmappedCount,0)}</b></div><div className="geo-compare-track wind-track"><i style={{width:`${100 * unmappedCount / Math.max(1, communicationSummary.currentAssetCount)}%`}}/></div></div>
          <div className="geo-plant-health"><div className="geo-section-title">Inactivity and status</div><div><span>Non-reporting 90+ days</span><b>{selected.commInactive}</b></div><div><span>Critical non-reporting</span><b className={selected.criticalAlerts ? 'geo-critical-value' : ''}><AlertTriangle />{selected.criticalAlerts}</b></div><p>REPORTEDMW is power in MW and is not treated as energy generation.</p></div>
        </aside></div>
        <footer className="page-footer"><span>TNPDCL Renewable Operations Console <i>·</i> Geographic Map · Database records</span></footer>
      </div></main>
  </div>
}
