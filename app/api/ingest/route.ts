import { hasIngestionAccess } from '@/lib/ingestion-auth'
import { runSimDatabase } from '@/lib/sim-database'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!process.env.TNPDCL_INGEST_TOKEN) return Response.json({ error: 'Live ingestion is disabled until TNPDCL_INGEST_TOKEN is configured.' }, { status: 503 })
  if (!hasIngestionAccess(request)) return Response.json({ error: 'Ingestion authorization failed.' }, { status: 401 })
  const contentLength = Number(request.headers.get('content-length') || 0)
  if (contentLength > 20 * 1024 * 1024) return Response.json({ error: 'Ingestion payloads must be 20 MB or smaller.' }, { status: 413 })
  try {
    const body = await request.json()
    if (!body || (!Array.isArray(body.plants) && !Array.isArray(body.communicationRecords))) {
      return Response.json({ error: 'Send plants and/or communicationRecords arrays.' }, { status: 400 })
    }
    const result = await runSimDatabase('ingest', {
      sourceName: typeof body.sourceName === 'string' ? body.sourceName.slice(0, 160) : 'live-ingestion-api',
      plants: Array.isArray(body.plants) ? body.plants : [],
      communicationRecords: Array.isArray(body.communicationRecords) ? body.communicationRecords : [],
    })
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Live record ingestion failed:', error)
    return Response.json({ error: 'Could not validate or add live records to the database.' }, { status: 400 })
  }
}
