import { hasIngestionAccess } from '@/lib/ingestion-auth'
import { runSimDatabase } from '@/lib/sim-database'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!process.env.TNPDCL_INGEST_TOKEN) return Response.json({ error: 'Communication import is disabled until TNPDCL_INGEST_TOKEN is configured.' }, { status: 503 })
  if (!hasIngestionAccess(request)) return Response.json({ error: 'Import authorization failed.' }, { status: 401 })
  if (Number(request.headers.get('content-length') || 0) > 20 * 1024 * 1024) return Response.json({ error: 'Workbook files must be 20 MB or smaller.' }, { status: 413 })
  try {
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.xlsx')) {
      return Response.json({ error: 'Choose an .xlsx communication workbook.' }, { status: 400 })
    }
    if (file.size > 20 * 1024 * 1024) return Response.json({ error: 'Workbook files must be 20 MB or smaller.' }, { status: 413 })
    const fileBase64 = Buffer.from(await file.arrayBuffer()).toString('base64')
    const result = await runSimDatabase<Record<string, unknown>>('import_communications', {
      sourceName: file.name.slice(0, 160), fileBase64,
    })
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Communication workbook import failed:', error)
    return Response.json({ error: 'Could not validate or add the communication records to the database.' }, { status: 400 })
  }
}
