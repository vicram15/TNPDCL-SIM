import { timingSafeEqual } from 'node:crypto'

export function hasIngestionAccess(request: Request) {
  const configured = process.env.TNPDCL_INGEST_TOKEN
  if (!configured) return false
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const expected = new Uint8Array(Buffer.from(configured))
  const actual = new Uint8Array(Buffer.from(supplied))
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}
