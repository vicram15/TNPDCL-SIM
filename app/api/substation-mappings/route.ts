import { hasIngestionAccess } from '@/lib/ingestion-auth'
import { runSimDatabase } from '@/lib/sim-database'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!process.env.TNPDCL_INGEST_TOKEN) return Response.json({ error: 'Mapping confirmation is disabled until TNPDCL_INGEST_TOKEN is configured.' }, { status: 503 })
  if (!hasIngestionAccess(request)) return Response.json({ error: 'Mapping authorization failed.' }, { status: 401 })
  try {
    const body = await request.json()
    if (typeof body.stationName !== 'string' || typeof body.district !== 'string') {
      return Response.json({ error: 'Send an exact stationName and confirmed district.' }, { status: 400 })
    }
    const result = await runSimDatabase('confirm_station_district', {
      stationName: body.stationName.slice(0, 240),
      district: body.district.slice(0, 120),
      confirmedBy: 'authorized_dashboard_user',
    })
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Substation mapping update failed:', error)
    return Response.json({ error: 'Could not validate or save the substation mapping.' }, { status: 400 })
  }
}
