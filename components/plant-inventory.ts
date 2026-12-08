export type Plant = {
  id: string
  provider: string
  district: string
  type: string
  capacity: string
  generation: string
  comm: string
  status: string
  inactive: number | null
  lastCommunicationAt?: string
  sourceName?: string
  sourceType?: string
  receivedAt?: string
  sectionName?: string
  substationName?: string
  canonicalStationName?: string
  mappingStatus?: string
  serviceNo?: string
  meterNo?: string
  reporting?: string
  nonReportingDays?: string | number | null
  signal?: string | number | null
  signalStatus?: string
  modemType?: string
  installedMw?: string
  reportedMw?: string
  simMatched?: boolean
  communicationHealth?: string
}

// The backend database is the source of truth. This export remains empty for
// modules that have not yet migrated to OperationsDataContext.
export const operationalPlants: Plant[] = []
