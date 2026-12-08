import { hasIngestionAccess } from '@/lib/ingestion-auth'
import { runSimDatabase } from '@/lib/sim-database'
import { normalizeRecords, parseCsv } from '@/lib/sim-inventory'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await runSimDatabase<Record<string, unknown>>('dashboard', { includeInventory: true })
    return Response.json({
      records: data.inventoryRecords,
      summary: data.inventorySummary,
      statusCounts: data.statusCounts,
      batches: data.batches,
      conflictCount: data.conflictCount,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Dashboard database read failed:', error)
    return Response.json({ error: 'Could not read the dashboard database.' }, { status: 503 })
  }
}

export async function POST(request: Request) {
  if (!process.env.TNPDCL_INGEST_TOKEN) return Response.json({ error: 'CSV import is disabled until TNPDCL_INGEST_TOKEN is configured.' }, { status: 503 })
  if (!hasIngestionAccess(request)) return Response.json({ error: 'Import authorization failed.' }, { status: 401 })
  const form = await request.formData()
  const file = form.get('file')
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.csv')) {
    return Response.json({ error: 'Choose a CSV file to import.' }, { status: 400 })
  }
  if (file.size > 20 * 1024 * 1024) return Response.json({ error: 'CSV files must be 20 MB or smaller.' }, { status: 413 })
  try {
    const parsed = parseCsv((await file.text()).replace(/^\uFEFF/, ''))
    if (!parsed.length) return Response.json({ error: 'The CSV contains no data rows.' }, { status: 400 })
    const headers = Object.keys(parsed[0]).map(header => header.toUpperCase())
    if (!headers.includes('SIM_NO') && !headers.includes('SIM_IMSI')) {
      return Response.json({ error: 'CSV needs a SIM_NO or SIM_IMSI column.' }, { status: 400 })
    }
    const result = await runSimDatabase<Record<string, unknown>>('import', { records: normalizeRecords(parsed), sourceName: file.name, sourceType: 'csv_import' })
    return Response.json({
      records: result.inventoryRecords,
      summary: result.summary,
      batches: result.batches,
      conflictCount: result.conflictCount,
      statusCounts: result.statusCounts,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('SIM CSV import failed:', error)
    return Response.json({ error: 'Could not validate or add the CSV records to the database.' }, { status: 500 })
  }
}
