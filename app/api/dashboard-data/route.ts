import { runSimDatabase } from '@/lib/sim-database'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await runSimDatabase('dashboard', { includeInventory: false })
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Dashboard database read failed:', error)
    return Response.json({ error: 'Could not read the dashboard database.' }, { status: 503 })
  }
}
