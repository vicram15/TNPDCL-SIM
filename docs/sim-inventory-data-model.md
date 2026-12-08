# TNPDCL operational data model

## Local database adapter

`scripts/sim_database.py` is the persistence boundary for the current local phase. It uses Python's standard-library SQLite driver and stores data at `data/tnpdcl.sqlite3` (override with `TNPDCL_DB_PATH`). The Next.js routes call this adapter through `lib/sim-database.ts`. This keeps the API/data contract independent of SQLite so a later phase can replace the adapter with the organization's database without changing the dashboard UI.

The dashboard reads database-backed APIs with `Cache-Control: no-store`. Client providers refresh every 15 seconds and refresh immediately after an import. Live senders post plant snapshots and communication observations to `POST /api/ingest`; workbook imports use `POST /api/communication-records`; SIM CSV imports use `POST /api/sim-inventory`. Both ingestion routes require `Authorization: Bearer <TNPDCL_INGEST_TOKEN>`. Set the token in `.env.local` before importing. This local phase exposes an ingestion API but does not connect to an Airtel or TNPDCL live feed; a configured sender must post new records.

## Tables and identity

- `sim_inventory`: one row per SIM inventory identity. `sim_no` is the primary key; unique nonblank IMSI is checked separately. `record_json` preserves source columns. `source_type`, `source_name`, and `ingested_at` identify provenance. APN/IP values remain server-side and are removed from dashboard responses.
- `communication_records`: a separate row per observation, keyed by deterministic `record_id`. It holds `plant_id`, `observed_at`, source-reported status, power (MW), optional verified `matched_sim_no`, source and receipt timestamps, and full source payload. Communication rows do not increase SIM inventory counts and do not overwrite SIM status.
- `plants`: current plant snapshots from live ingestion, upserted by the sender's plant ID.
- `ingestion_batches`: source filename/name, import time, received and inserted counts, duplicate/conflict/rejected counts, and validation details.
- `sim_inventory_conflicts` and `communication_record_conflicts`: preserve conflicting incoming payloads separately; existing rows are not overwritten.
- `station_district_mappings`: original mapping station label, normalized lookup key, confirmed district, suggested district, review status/reason, source row, and reviewer/time for manual confirmations. Mapping changes are audited in `ingestion_batches`.

### Communication workbook mapping

`data/Active_Airtel_Sims.xlsx` and `data/Inactive_Airtel_Sims.xlsx` seed the same communication table as separate source observations. Each source row retains all 29 original workbook columns and its source filename. Workbook aliases `INSMW` and `REPMW` are also exposed as `INSTALLEDMW` and `REPORTEDMW`. Excel serial values are additionally converted into `SYSTEMRTC_ISO` and `LASTUPDATEDRTC_ISO`; original serial fields are preserved. `REPORTEDMW` is a power value in MW, never energy generation. The database migration clears legacy XLSX values from `generation_mwh` and stores them in `reported_mw`.

`SSWEGID` is used as the communication asset/plant identifier, not as a SIM identifier. The workbook has no SIM number, IMSI, or mobile-number column. The only cross-source candidate is workbook `SIMIP` and SIM inventory `IP_ADDRESS1`. In this import, every `SIMIP` matched exactly one unique inventory IP, so the backend stores a SIM foreign-key relationship for 2,879 records. IP values are not returned to clients; dashboard rows show only whether a verified match exists. Records that do not have one unique match remain unmatched.

Communication health is calculated from source fields:

- `REPORTING=1` and `SIGNALSTATUS` `Good`/`Normal`: reporting with healthy signal.
- `REPORTING=1` and `SIGNALSTATUS` `Weak`/`No Signal`: reporting with weak/no signal.
- `REPORTING=0`: non-reporting.
- Other or missing reporting/signal combinations: unknown/incomplete.

Inactivity buckets use `NONREPORTINGDAYS`: Normal (<90), Watch (90–179), Warning (180–364), Critical (365+), or Unknown for missing/invalid values. The dashboard retains the `SYSTEMRTC` source date (3 May 2025) and labels it as a historical snapshot, not a live reading; database receipt time is shown separately. `LASTUPDATEDRTC` is retained per row. Service number, meter number, and SSWEGID are not treated as SIM identifiers.

## Import and update behavior

CSV/XLSX imports are additive. Exact records are counted as duplicates and skipped. Conflicting communication observations with the same `SSWEGID`, `SYSTEMRTC`, `BLOCKTIME`, and `BLOCKID` are preserved in the conflict table instead of replacing the existing observation. Rows missing both a communication asset ID and substation ID are rejected and counted. Live plant snapshots upsert by plant ID; communication records append once by record ID. Every import/live batch retains its source and receive timestamp. Workbook reconciliation compares `SSWEGID`, `METERNO`, and `SERVICENO` in that order as record identifiers and reports unmatched rows without inferring an identity. Repeated substation/plant names are descriptive groupings, not record keys.

## Imported dataset validation

The SIM CSV has 3,429 rows: 3,419 `ACTIVATED`, 10 `AVAILABLE`; all SIM numbers and IMSIs are present and unique. There are five distinct mobile values (one repeated value occurs 3,425 times). 682 activation dates contain year 0017/0018 and remain unchanged.

The active SIM workbook has 2,879 rows and 29 columns. Validation found 0 exact duplicate rows, 0 missing plant/service/meter IDs, 0 invalid timestamps, 0 out-of-range signal values (signal range accepted as 0–99), and 14 missing signal readings. It contains 2,399 reporting and 480 non-reporting rows; source `REPORTING`/`NONREPORTING` flags disagree on 176 rows, which are retained and surfaced in summary diagnostics. There are 40 reporting rows with `Weak` or `No Signal` status. All records have unique `METERNO` and `SSWEGID` in this source.

The inactive workbook has 1,242 rows and 29 columns. Its filename is not used for classification: 1,116 rows have `REPORTING=1`, 126 have `REPORTING=0`, and the source flag pair disagrees in 32 rows. The 1,242 rows have 1,242 distinct meters and SSWEGIDs; two service-number values are repeated across four rows and those rows are marked for manual review. There are no exact duplicate rows, invalid timestamps, invalid reporting values, or out-of-range signal values; four signal readings are missing. Against the active workbook, 0 rows matched by SSWEGID, meter number, or service number; all 1,242 are reported unmatched to existing communication records. There are no identified cross-source duplicate or conflicting records. Repeated substation/plant name combinations are retained because their meter and SSWEGID identifiers differ. The source `SYSTEMRTC` is 3 May 2025. Its `NONREPORTINGDAYS` distribution is Normal 1,196, Watch 17, Warning 12, Critical 17. `SIMIP` matched no inventory IP in this inactive source, so those records remain without a verified SIM relation.

After both workbooks are loaded, the database has 4,121 communication observations across 4,121 distinct SSWEGID assets: 3,515 reporting, 606 non-reporting, 43 reporting with weak/no signal, and 0 unknown. The current latest-per-asset inactivity distribution is Normal 3,911, Watch 48, Warning 65, Critical 97. These counts reflect May 2025 source observations and are not presented as November 2026 live state. Power records are stored in `reported_mw`; `generation_mwh` is empty for the workbook source rows.

### District mapping

Both worksheets in the supplied Numbers source were inspected. `District Mapping` contains 406 locations; `Summary` is used only to validate the mapping count and Active/Inactive source row totals. Its reference counts are not ingested as communication records. The database stores 406 station mappings in `station_district_mappings`: 386 confirmed district rows and 20 `Needs verification` rows. The entry `110/22kv mangoon.` remains unverified. It has no suggested district because the source marks it `Needs verification` and provides no alternative.

Station matching uses Unicode NFKC normalization, case folding, trimming, and punctuation/whitespace removal for formatting equivalence. This is exact normalized matching, not fuzzy similarity. Five normalized keys have multiple canonical labels; all labels in each collision point to the same district, so district assignment is unambiguous while original and canonical station names remain separate. These formatting variants result in 381 distinct normalized substations among the 386 confirmed mapping rows. No normalized key points to more than one district. The 20 verification rows match 20 communication station names but remain excluded from district statistics: 156 communication records are unverified and 3,965 are district-mapped. The mapped records include 2,752 rows from `Active_Airtel_Sims.xlsx` and 1,213 from `Inactive_Airtel_Sims.xlsx`, across 36 districts. Only the communication record relationship can connect a SIM to mapping data; the SIM inventory itself has no station assignment.

District statistics use confirmed mapping rows only and calculate source-specific Active/Inactive counts, `REPORTING` counts, inactivity categories, weak-signal counts, and installed MW from communication observations. Unverified Substations lists original names, suggested districts where available, source filenames/counts, verification status, and review reason. Authorized reviewers can confirm/correct mapped stations, or add a mapping for a new unmatched source station, using the ingestion token. Reviewer and timestamp are stored and dashboard district totals refresh from the database.

## Future live database integration

Keep these entity boundaries and field meanings when switching to the organization's database. Live providers should send stable IDs, observation timestamps, original source names, and source-reported status through the ingestion boundary. If an authoritative SIM number, IMSI, or mobile number is present, match only exact values with uniqueness checks. Do not infer SIM identity from `SERVICENO`, `METERNO`, or `SSWEGID`, and do not infer communication success from SIM inventory status.
