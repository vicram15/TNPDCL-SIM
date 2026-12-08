export type SimInventoryRecord = Record<string, string> & {
  MOBILE_NUMBER: string
  SIM_NO: string
  SIM_IMSI: string
  SIM_STATUS: string
  PLAN_NAME: string
  ACTIVATION_DATE: string
  ONBOARDING_DATE: string
}

export type SimInventorySummary = {
  sourceFilename: string
  importedAt: string
  totalSourceRows: number
  validRecords: number
  duplicateRecords: number
  insertedRecords?: number
  conflictRecords?: number
  rejectedRecords: number
  missingIdentifiers: { simNumber: number; imsi: number; mobileNumber: number }
  invalidDates: { activationDate: number; onboardingDate: number }
  statusDateInconsistencies: { activatedMissingActivationDate: number; availableWithActivationDate: number }
  duplicateSimNumbers: number
  repeatedImsiValues: number
  repeatedMobileNumbers: number
  distinctMobileNumbers: number
  largestMobileNumberGroupSize: number
  statusCounts: Record<string, number>
}

export type SimInventoryStore = { summary: SimInventorySummary; records: SimInventoryRecord[] }

// Small RFC 4180 compatible parser so CSV imports need no new runtime dependency.
export function parseCsv(source: string) {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1 }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(cell); cell = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1
      row.push(cell); cell = ''
      if (row.some(value => value.trim())) rows.push(row)
      row = []
    } else cell += char
  }
  row.push(cell)
  if (row.some(value => value.trim())) rows.push(row)
  if (!rows.length) return []
  const headers = rows[0].map((header, index) => (index === 0 ? header.replace(/^\uFEFF/, '') : header).trim())
  return rows.slice(1).map(values => Object.fromEntries(headers.map((header, index) => [header, (values[index] ?? '').trim()])))
}

function cleanIdentifier(value: string | undefined) {
  return (value ?? '').trim().replace(/^'+/, '').trim()
}

export function summarizeInventory(records: SimInventoryRecord[], sourceFilename: string, importedAt = new Date().toISOString()): SimInventorySummary {
  const counts = (field: string) => {
    const result = new Map<string, number>()
    records.forEach(record => {
      const value = cleanIdentifier(record[field])
      if (value) result.set(value, (result.get(value) ?? 0) + 1)
    })
    return result
  }
  const sims = counts('SIM_NO')
  const imsis = counts('SIM_IMSI')
  const mobiles = counts('MOBILE_NUMBER')
  const duplicateSimNumbers = [...sims.values()].filter(count => count > 1).length
  const repeatedImsiValues = [...imsis.values()].filter(count => count > 1).length
  const repeatedMobileNumbers = [...mobiles.values()].filter(count => count > 1).length
  const rejectedRecords = records.filter(record => !cleanIdentifier(record.SIM_NO) && !cleanIdentifier(record.SIM_IMSI)).length
  const statusCounts: Record<string, number> = {}
  records.forEach(record => {
    const status = cleanIdentifier(record.SIM_STATUS) || '(blank)'
    statusCounts[status] = (statusCounts[status] ?? 0) + 1
  })
  const invalidDateCount = (field: 'ACTIVATION_DATE' | 'ONBOARDING_DATE') => records.filter(record => {
    const value = (record[field] ?? '').trim().replace(/^\t+/, '')
    if (!value) return false
    const match = value.match(/-(\d{4})\b/)
    const year = match ? Number(match[1]) : NaN
    return !Number.isFinite(year) || year < 1900 || year > new Date().getFullYear() + 1
  }).length
  return {
    sourceFilename, importedAt, totalSourceRows: records.length, validRecords: records.length - rejectedRecords,
    duplicateRecords: records.filter(record => {
      const sim = cleanIdentifier(record.SIM_NO), imsi = cleanIdentifier(record.SIM_IMSI)
      return (!!sim && (sims.get(sim) ?? 0) > 1) || (!!imsi && (imsis.get(imsi) ?? 0) > 1)
    }).length,
    rejectedRecords,
    missingIdentifiers: {
      simNumber: records.filter(record => !cleanIdentifier(record.SIM_NO)).length,
      imsi: records.filter(record => !cleanIdentifier(record.SIM_IMSI)).length,
      mobileNumber: records.filter(record => !cleanIdentifier(record.MOBILE_NUMBER)).length,
    },
    invalidDates: { activationDate: invalidDateCount('ACTIVATION_DATE'), onboardingDate: invalidDateCount('ONBOARDING_DATE') },
    statusDateInconsistencies: {
      activatedMissingActivationDate: records.filter(record => cleanIdentifier(record.SIM_STATUS) === 'ACTIVATED' && !cleanIdentifier(record.ACTIVATION_DATE)).length,
      availableWithActivationDate: records.filter(record => cleanIdentifier(record.SIM_STATUS) === 'AVAILABLE' && !!cleanIdentifier(record.ACTIVATION_DATE)).length,
    },
    duplicateSimNumbers, repeatedImsiValues, repeatedMobileNumbers,
    distinctMobileNumbers: mobiles.size,
    largestMobileNumberGroupSize: Math.max(0, ...mobiles.values()),
    statusCounts,
  }
}

export function normalizeRecords(input: Record<string, string>[]): SimInventoryRecord[] {
  return input.map(record => {
    const normalized: Record<string, string> = {}
    for (const [key, value] of Object.entries(record)) normalized[key.trim().toUpperCase()] = (value ?? '').trim()
    for (const field of ['MOBILE_NUMBER', 'SIM_NO', 'SIM_IMSI', 'SIM_STATUS', 'PLAN_NAME', 'ACTIVATION_DATE', 'ONBOARDING_DATE']) {
      if (!(field in normalized)) normalized[field] = ''
    }
    return normalized as SimInventoryRecord
  })
}

// APN and IP values stay in the private server-side store until authorization exists.
export function publicInventory(store: SimInventoryStore) {
  return {
    summary: store.summary,
    records: store.records.map(({ APN1: _apn, IP_ADDRESS1: _ip, ...record }) => record),
  }
}
