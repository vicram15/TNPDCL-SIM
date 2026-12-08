#!/usr/bin/env python3
"""Local SQLite adapter for the TNPDCL dashboard API."""
import json
import os
import sqlite3
import sys
import base64
import hashlib
import io
import re
import unicodedata
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = Path(os.environ.get('TNPDCL_DB_PATH', ROOT / 'data' / 'tnpdcl.sqlite3'))
SEED_PATH = ROOT / 'data' / 'sim-inventory.json'
COMMUNICATION_SEED_PATH = ROOT / 'data' / 'Active_Airtel_Sims.xlsx'
INACTIVE_COMMUNICATION_SEED_PATH = ROOT / 'data' / 'Inactive_Airtel_Sims.xlsx'
DISTRICT_MAPPING_SEED_PATH = ROOT / 'data' / 'district_mapping.xlsx'
XLSX_NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}


def now():
    return datetime.now(timezone.utc).isoformat()


def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=20)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA busy_timeout=20000')
    db.executescript('''
      CREATE TABLE IF NOT EXISTS sim_inventory (
        sim_no TEXT PRIMARY KEY,
        sim_imsi TEXT NOT NULL DEFAULT '',
        mobile_number TEXT NOT NULL DEFAULT '',
        sim_status TEXT NOT NULL DEFAULT '',
        record_json TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_name TEXT NOT NULL,
        ingested_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS sim_inventory_imsi_unique
        ON sim_inventory(sim_imsi) WHERE sim_imsi <> '';
      CREATE TABLE IF NOT EXISTS plants (
        plant_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT '',
        district TEXT NOT NULL DEFAULT '',
        technology TEXT NOT NULL DEFAULT '',
        capacity_mw REAL NOT NULL DEFAULT 0,
        source_name TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS communication_records (
        record_id TEXT PRIMARY KEY,
        sim_no TEXT NOT NULL DEFAULT '',
        plant_id TEXT NOT NULL DEFAULT '',
        observed_at TEXT NOT NULL,
        communication_status TEXT NOT NULL DEFAULT '',
        generation_mwh REAL,
        reported_mw REAL,
        matched_sim_no TEXT REFERENCES sim_inventory(sim_no),
        source_type TEXT NOT NULL DEFAULT 'live',
        source_name TEXT NOT NULL,
        received_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS communication_records_observed
        ON communication_records(observed_at);
      CREATE TABLE IF NOT EXISTS ingestion_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_type TEXT NOT NULL,
        source_name TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        total_source_rows INTEGER NOT NULL,
        inserted_records INTEGER NOT NULL,
        duplicate_records INTEGER NOT NULL,
        conflict_records INTEGER NOT NULL,
        rejected_records INTEGER NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS sim_inventory_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        identity_type TEXT NOT NULL,
        identity_value TEXT NOT NULL,
        existing_json TEXT NOT NULL,
        incoming_json TEXT NOT NULL,
        source_name TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS communication_record_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        natural_key TEXT NOT NULL,
        existing_json TEXT NOT NULL,
        incoming_json TEXT NOT NULL,
        source_name TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS station_district_mappings (
        mapping_id INTEGER PRIMARY KEY AUTOINCREMENT,
        station_name TEXT NOT NULL,
        normalized_name TEXT NOT NULL,
        district TEXT NOT NULL DEFAULT '',
        suggested_district TEXT NOT NULL DEFAULT '',
        verification_status TEXT NOT NULL DEFAULT 'unverified',
        reason TEXT NOT NULL DEFAULT '',
        source_name TEXT NOT NULL,
        source_row INTEGER NOT NULL DEFAULT 0,
        match_method TEXT NOT NULL DEFAULT 'normalized_exact',
        confirmed_at TEXT NOT NULL DEFAULT '',
        confirmed_by TEXT NOT NULL DEFAULT '',
        UNIQUE(source_name, source_row)
      );
      CREATE INDEX IF NOT EXISTS station_district_normalized
        ON station_district_mappings(normalized_name);
    ''')
    comm_columns = {row['name'] for row in db.execute('PRAGMA table_info(communication_records)')}
    if 'matched_sim_no' not in comm_columns:
        db.execute('ALTER TABLE communication_records ADD COLUMN matched_sim_no TEXT REFERENCES sim_inventory(sim_no)')
    if 'source_type' not in comm_columns:
        db.execute("ALTER TABLE communication_records ADD COLUMN source_type TEXT NOT NULL DEFAULT 'live'")
        db.execute("UPDATE communication_records SET source_type='manual_import' WHERE lower(source_name) LIKE '%.xlsx'")
    if 'reported_mw' not in comm_columns:
        db.execute('ALTER TABLE communication_records ADD COLUMN reported_mw REAL')
        db.execute("UPDATE communication_records SET reported_mw=generation_mwh, generation_mwh=NULL WHERE lower(source_name) LIKE '%.xlsx'")
    db.execute("UPDATE communication_records SET source_type='manual_import' WHERE lower(source_name) LIKE '%.xlsx' AND source_type='live'")
    db.execute("UPDATE communication_records SET reported_mw=generation_mwh, generation_mwh=NULL WHERE lower(source_name) LIKE '%.xlsx' AND generation_mwh IS NOT NULL AND reported_mw IS NULL")
    seed_if_empty(db)
    seed_communications_if_empty(db)
    seed_inactive_communications_if_missing(db)
    seed_station_district_mappings_if_empty(db)
    return db


def excel_column_index(reference):
    letters = re.match(r'[A-Z]+', reference or '', re.I)
    if not letters:
        return -1
    index = 0
    for char in letters.group(0).upper():
        index = index * 26 + ord(char) - 64
    return index - 1


def excel_date(value):
    try:
        number = float(value)
        return (datetime(1899, 12, 30) + timedelta(days=number)).isoformat(timespec='seconds')
    except (ValueError, TypeError, OverflowError):
        return ''


def parse_xlsx(content):
    """Read the first worksheet as row dictionaries without third-party packages."""
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        shared = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            root = ET.fromstring(archive.read('xl/sharedStrings.xml'))
            shared = [''.join(part.text or '' for part in entry.findall('.//m:t', XLSX_NS)) for entry in root.findall('m:si', XLSX_NS)]
        sheet_names = sorted((name for name in archive.namelist() if re.fullmatch(r'xl/worksheets/sheet\d+\.xml', name)))
        if not sheet_names:
            raise ValueError('Workbook has no readable worksheet.')
        root = ET.fromstring(archive.read(sheet_names[0]))
        matrix = []
        for row in root.findall('m:sheetData/m:row', XLSX_NS):
            values = {}
            for cell in row.findall('m:c', XLSX_NS):
                index = excel_column_index(cell.get('r'))
                kind = cell.get('t')
                if kind == 'inlineStr':
                    value = ''.join(part.text or '' for part in cell.findall('.//m:t', XLSX_NS))
                else:
                    value = cell.findtext('m:v', namespaces=XLSX_NS) or ''
                    if kind == 's' and value:
                        value = shared[int(value)]
                values[index] = value
            matrix.append(values)
        if not matrix:
            return []
        width = max(matrix[0].keys(), default=-1) + 1
        headers = [str(matrix[0].get(i, '')).strip().upper() for i in range(width)]
        return [
            {header: str(row.get(i, '')).strip() for i, header in enumerate(headers) if header}
            for row in matrix[1:] if any(str(value).strip() for value in row.values())
        ]


def parse_xlsx_sheets(content):
    """Read all workbook sheets as row dictionaries, keyed by sheet name."""
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        shared = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            root = ET.fromstring(archive.read('xl/sharedStrings.xml'))
            shared = [''.join(part.text or '' for part in entry.findall('.//m:t', XLSX_NS)) for entry in root.findall('m:si', XLSX_NS)]
        workbook = ET.fromstring(archive.read('xl/workbook.xml'))
        relationships = ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))
        rel_ns = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
        targets = {item.get('Id'): item.get('Target') for item in relationships}
        result = {}
        for sheet in workbook.findall('m:sheets/m:sheet', XLSX_NS):
            target = targets[sheet.get(rel_ns)]
            sheet_path = 'xl/' + target.lstrip('/')
            root = ET.fromstring(archive.read(sheet_path))
            matrix = []
            for row in root.findall('m:sheetData/m:row', XLSX_NS):
                values = {}
                for cell in row.findall('m:c', XLSX_NS):
                    index = excel_column_index(cell.get('r'))
                    kind = cell.get('t')
                    if kind == 'inlineStr':
                        value = ''.join(part.text or '' for part in cell.findall('.//m:t', XLSX_NS))
                    else:
                        value = cell.findtext('m:v', namespaces=XLSX_NS) or ''
                        if kind == 's' and value:
                            value = shared[int(value)]
                    values[index] = str(value).strip()
                matrix.append(values)
            if not matrix:
                result[sheet.get('name', '')] = []
                continue
            width = max(matrix[0].keys(), default=-1) + 1
            headers = [str(matrix[0].get(i, '')).strip() for i in range(width)]
            result[sheet.get('name', '')] = [
                {headers[i]: str(row.get(i, '')).strip() for i in range(len(headers)) if headers[i]}
                for row in matrix[1:] if any(str(value).strip() for value in row.values())
            ]
        return result


def normalize_station_name(value):
    value = unicodedata.normalize('NFKC', str(value or '')).casefold().strip()
    return ''.join(character for character in value if character.isalnum())


def seed_station_district_mappings_if_empty(db):
    if db.execute('SELECT COUNT(*) FROM station_district_mappings').fetchone()[0] or not DISTRICT_MAPPING_SEED_PATH.exists():
        return
    sheets = parse_xlsx_sheets(DISTRICT_MAPPING_SEED_PATH.read_bytes())
    rows = sheets.get('District Mapping', [])
    if not rows or not {'SUBSTATIONNAME (Location)', 'DISTRICT'}.issubset(rows[0]):
        raise ValueError('District mapping workbook needs District Mapping with SUBSTATIONNAME (Location) and DISTRICT columns.')
    timestamp = now()
    with db:
        for index, row in enumerate(rows, start=2):
            station = str(row.get('SUBSTATIONNAME (Location)', '')).strip()
            district = str(row.get('DISTRICT', '')).strip()
            if not station:
                continue
            pending = not district or district.casefold() == 'needs verification'
            db.execute('''INSERT INTO station_district_mappings
              (station_name, normalized_name, district, suggested_district, verification_status, reason, source_name, source_row)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
              (station, normalize_station_name(station), '' if pending else district,
               '' if pending else district, 'unverified' if pending else 'verified',
               'District marked Needs verification in source workbook.' if pending else '',
               'district mapping.numbers', index))
        summary_rows = sheets.get('Summary', [])
        summary = {row.get('DETAIL', ''): row.get('VALUE', '') for row in summary_rows}
        imported = len([row for row in rows if row.get('SUBSTATIONNAME (Location)', '').strip()])
        if imported != 406 or str(summary.get('Unique substation locations', '')) != '406':
            raise ValueError(f'District mapping source count check failed: mapping rows={imported}, summary={summary.get("Unique substation locations", "missing")}')
        for label, source_file in (('Active SIM source records', 'Active_Airtel_Sims.xlsx'), ('Inactive SIM source records', 'Inactive_Airtel_Sims.xlsx')):
            source_count = db.execute('SELECT COUNT(*) FROM communication_records WHERE source_name=?', (source_file,)).fetchone()[0]
            if summary.get(label) and int(summary[label]) != source_count:
                raise ValueError(f'District mapping summary reference {label}={summary[label]} does not match imported source count {source_count}.')
        db.execute('''INSERT INTO ingestion_batches
          (source_type, source_name, imported_at, total_source_rows, inserted_records, duplicate_records, conflict_records, rejected_records, details_json)
          VALUES ('mapping_import', 'district mapping.numbers', ?, ?, ?, 0, 0, 0, ?)''',
          (timestamp, imported, imported, json.dumps({'sourceSheets': list(sheets), 'districtMappingRows': imported,
           'summaryReferenceOnly': summary}, ensure_ascii=False)))


def resolve_station_district(db, station_name):
    normalized = normalize_station_name(station_name)
    if not normalized:
        return {'district': '', 'canonicalStationName': '', 'mappingStatus': 'unverified', 'mappingReason': 'Missing source substation name.'}
    rows = [dict(row) for row in db.execute('SELECT * FROM station_district_mappings WHERE normalized_name=?', (normalized,))]
    if not rows:
        return {'district': '', 'canonicalStationName': '', 'mappingStatus': 'unverified', 'mappingReason': 'No matching station name exists in the district mapping source.'}
    if any(row['verification_status'] != 'verified' or not row['district'] for row in rows):
        return {'district': '', 'canonicalStationName': rows[0]['station_name'], 'mappingStatus': 'unverified',
                'mappingReason': '; '.join(sorted({row['reason'] or 'District requires verification.' for row in rows}))}
    districts = {row['district'].casefold() for row in rows}
    if len(districts) != 1:
        return {'district': '', 'canonicalStationName': '', 'mappingStatus': 'ambiguous', 'mappingReason': 'Normalized name maps to more than one district; manual review required.'}
    exact = next((row for row in rows if row['station_name'].casefold() == str(station_name).strip().casefold()), None)
    canonical = exact or sorted(rows, key=lambda row: (len(row['station_name']), row['station_name'].casefold()))[0]
    return {'district': canonical['district'], 'canonicalStationName': canonical['station_name'],
            'mappingStatus': 'verified', 'mappingReason': '', 'matchMethod': 'case_and_format_normalized_exact'}


def update_station_district_mapping(db, request):
    station = str(request.get('stationName') or '').strip()
    district = str(request.get('district') or '').strip()
    if not station or not district or district.casefold() == 'needs verification':
        raise ValueError('Station name and a confirmed district are required.')
    matches = db.execute('SELECT * FROM station_district_mappings WHERE station_name=?', (station,)).fetchall()
    if len(matches) > 1:
        raise ValueError('The station name must match exactly one source mapping row.')
    timestamp = now()
    with db:
        if matches:
            db.execute('''UPDATE station_district_mappings SET district=?, verification_status='verified', reason='',
              confirmed_at=?, confirmed_by=? WHERE mapping_id=?''',
              (district, timestamp, str(request.get('confirmedBy') or 'authorized_import_user')[:120], matches[0]['mapping_id']))
        else:
            db.execute('''INSERT INTO station_district_mappings
              (station_name, normalized_name, district, suggested_district, verification_status, reason, source_name, source_row, match_method, confirmed_at, confirmed_by)
              VALUES (?, ?, ?, ?, 'verified', '', 'manual district mapping', ?, 'authorized_manual_confirmation', ?, ?)''',
              (station, normalize_station_name(station), district, district, int(datetime.now(timezone.utc).timestamp() * 1_000_000), timestamp,
               str(request.get('confirmedBy') or 'authorized_import_user')[:120]))
        details = {'stationName': station, 'district': district, 'confirmedAt': timestamp}
        db.execute('''INSERT INTO ingestion_batches
          (source_type, source_name, imported_at, total_source_rows, inserted_records, duplicate_records, conflict_records, rejected_records, details_json)
          VALUES ('mapping_confirmation', 'district mapping.numbers', ?, 1, 1, 0, 0, 0, ?)''',
          (timestamp, json.dumps(details, ensure_ascii=False)))
    return {'stationName': station, 'district': district, 'verificationStatus': 'verified', 'confirmedAt': timestamp}


def correlation_for_ip(db, ip):
    if not ip:
        return None
    hits = db.execute("SELECT sim_no FROM sim_inventory WHERE trim(json_extract(record_json, '$.IP_ADDRESS1'))=?", (ip,)).fetchall()
    return hits[0]['sim_no'] if len(hits) == 1 else None


def communication_health(row):
    declared = str(row.get('COMMUNICATION_HEALTH') or row.get('communicationStatus') or '').strip().lower().replace('-', '_').replace(' ', '_')
    declared_aliases = {'reporting_healthy': 'reporting_healthy', 'healthy': 'reporting_healthy', 'online': 'reporting_healthy',
                        'reporting_weak_signal': 'reporting_weak_signal', 'weak_signal': 'reporting_weak_signal',
                        'non_reporting': 'non_reporting', 'not_reporting': 'non_reporting', 'offline': 'non_reporting',
                        'unknown': 'unknown', 'unknown_incomplete': 'unknown'}
    if declared in declared_aliases:
        return declared_aliases[declared]
    reporting = str(row.get('REPORTING', row.get('reporting', ''))).strip()
    signal = str(row.get('SIGNALSTATUS', row.get('signalStatus', ''))).strip().lower()
    if reporting == '0':
        return 'non_reporting'
    if reporting == '1' and signal in ('good', 'normal'):
        return 'reporting_healthy'
    if reporting == '1' and signal in ('weak', 'no signal'):
        return 'reporting_weak_signal'
    return 'unknown'


def normalize_communication(row):
    item = dict(row)
    item['SYSTEMRTC_ISO'] = excel_date(row.get('SYSTEMRTC'))
    item['LASTUPDATEDRTC_ISO'] = excel_date(row.get('LASTUPDATEDRTC'))
    item['INSTALLEDMW'] = row.get('INSMW', '')
    item['REPORTEDMW'] = row.get('REPMW', '')
    item['COMMUNICATION_HEALTH'] = communication_health(item)
    return item


def communication_natural_key(row):
    return '|'.join(str(row.get(key, '')).strip() for key in ('SSWEGID', 'SYSTEMRTC', 'BLOCKTIME', 'BLOCKID'))


def import_communication_rows(db, rows, source, source_type='csv_import'):
    timestamp = now()
    inserted = duplicates = conflicts = rejected = matched = 0
    reconciliation = reconcile_communication_rows(db, rows, source)
    seen = {}
    ip_map = {}
    for inventory_row in db.execute("SELECT sim_no, json_extract(record_json, '$.IP_ADDRESS1') AS inventory_ip FROM sim_inventory"):
        ip = str(inventory_row['inventory_ip'] or '').strip()
        if ip:
            ip_map[ip] = inventory_row['sim_no'] if ip not in ip_map else None
    for source_row in rows:
        item = normalize_communication(source_row)
        plant_id = str(item.get('SSWEGID') or '').strip()
        substation = str(item.get('SUBSTATIONNAME') or '').strip()
        natural_key = communication_natural_key(item)
        if not plant_id and not substation:
            rejected += 1
            continue
        canonical = json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        record_id = hashlib.sha256(canonical.encode('utf-8')).hexdigest()
        previous = db.execute('SELECT payload_json FROM communication_records WHERE record_id=?', (record_id,)).fetchone()
        if record_id in seen or previous:
            duplicates += 1
            continue
        collision = db.execute('''SELECT payload_json FROM communication_records WHERE
          json_extract(payload_json, '$.SSWEGID')=? AND json_extract(payload_json, '$.SYSTEMRTC')=?
          AND json_extract(payload_json, '$.BLOCKTIME')=? AND json_extract(payload_json, '$.BLOCKID')=? LIMIT 1''',
          (item.get('SSWEGID', ''), item.get('SYSTEMRTC', ''), item.get('BLOCKTIME', ''), item.get('BLOCKID', ''))).fetchone()
        if collision:
            conflicts += 1
            db.execute('''INSERT INTO communication_record_conflicts
              (natural_key, existing_json, incoming_json, source_name, received_at) VALUES (?, ?, ?, ?, ?)''',
              (natural_key, collision['payload_json'], canonical, source, timestamp))
            continue
        matched_sim = ip_map.get(str(item.get('SIMIP') or '').strip())
        matched += bool(matched_sim)
        observed = item.get('LASTUPDATEDRTC_ISO') or item.get('SYSTEMRTC_ISO') or timestamp
        reporting = str(item.get('REPORTING', '')).strip()
        try: reported_mw = float(item.get('REPORTEDMW', item.get('REPMW'))) if item.get('REPORTEDMW', item.get('REPMW')) not in ('', None) else None
        except (ValueError, TypeError): reported_mw = None
        db.execute('''INSERT INTO communication_records
          (record_id, sim_no, plant_id, observed_at, communication_status, generation_mwh, reported_mw,
           matched_sim_no, source_type, source_name, received_at, payload_json)
          VALUES (?, '', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)''',
          (record_id, plant_id, observed, communication_health(item), reported_mw, matched_sim, source_type, source, timestamp, canonical))
        seen[record_id] = True
        inserted += 1
    summary = communication_summary(rows)
    summary.update({'sourceFilename': source, 'importedAt': timestamp, 'totalSourceRows': len(rows),
                    'insertedRecords': inserted, 'duplicateRecords': duplicates,
                    'conflictRecords': conflicts, 'rejectedRecords': rejected,
                    'simMatchedRecords': matched, 'simUnmatchedRecords': inserted - matched,
                    'reconciliation': reconciliation})
    db.execute('''INSERT INTO ingestion_batches
      (source_type, source_name, imported_at, total_source_rows, inserted_records, duplicate_records, conflict_records, rejected_records, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)''',
      (source_type, source, timestamp, len(rows), inserted, duplicates, conflicts, rejected, json.dumps(summary, ensure_ascii=False)))
    db.commit()
    return summary


def reconcile_communication_rows(db, rows, source_name=''):
    """Compare an incoming workbook with existing communication sources by authoritative IDs."""
    existing = [json.loads(row['payload_json']) for row in db.execute('SELECT payload_json FROM communication_records WHERE source_name<>?', (source_name,))]
    id_fields = ('SSWEGID', 'METERNO', 'SERVICENO')
    existing_indexes = {field: {} for field in id_fields}
    for record in existing:
        for field in id_fields:
            value = str(record.get(field, '') or '').strip().casefold()
            if value:
                existing_indexes[field].setdefault(value, []).append(record)

    incoming_counts = {field: {} for field in id_fields}
    exact_payloads = set()
    exact_duplicates = 0
    repeated_identifiers = {field: 0 for field in id_fields}
    manual_review_rows = set()
    combo_counts = {}
    matched_rows = unmatched_rows = conflicting_rows = cross_source_duplicates = timestamp_differences = reporting_status_conflicts = 0
    for index, source_row in enumerate(rows):
        row = normalize_communication(source_row)
        canonical = json.dumps(source_row, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        if canonical in exact_payloads:
            exact_duplicates += 1
            manual_review_rows.add(index)
        exact_payloads.add(canonical)

        matches = {}
        for field in id_fields:
            value = str(source_row.get(field, '') or '').strip().casefold()
            if not value:
                continue
            prior_count = incoming_counts[field].get(value, 0)
            if prior_count:
                repeated_identifiers[field] += 1
                if field == 'SERVICENO':
                    manual_review_rows.add(index)
                    for prior_index, prior_row in enumerate(rows[:index]):
                        if str(prior_row.get(field, '') or '').strip().casefold() == value:
                            manual_review_rows.add(prior_index)
            incoming_counts[field][value] = prior_count + 1
            for prior in existing_indexes[field].get(value, []):
                matches.setdefault(id(prior), prior)

        combo = (str(source_row.get('SUBSTATIONNAME', '') or '').strip().casefold(), str(source_row.get('WEGNAME', '') or '').strip().casefold())
        if all(combo):
            combo_counts[combo] = combo_counts.get(combo, 0) + 1
        if not matches:
            unmatched_rows += 1
            continue
        matched_rows += 1
        same = False
        conflict = False
        timestamp_difference = False
        reporting_status_conflict = False
        for prior in matches.values():
            if all(str(prior.get(key, '') or '') == str(source_row.get(key, '') or '') for key in source_row):
                same = True
            same_observation = all(str(prior.get(key, '') or '') == str(source_row.get(key, '') or '') for key in ('SSWEGID', 'SYSTEMRTC', 'BLOCKTIME', 'BLOCKID'))
            strong_identity = any(str(source_row.get(key, '') or '').strip() and str(prior.get(key, '') or '').strip().casefold() == str(source_row.get(key, '') or '').strip().casefold() for key in ('SSWEGID', 'METERNO'))
            timestamp_difference = timestamp_difference or (strong_identity and str(prior.get('LASTUPDATEDRTC', '') or '') != str(source_row.get('LASTUPDATEDRTC', '') or ''))
            reporting_status_conflict = reporting_status_conflict or (same_observation and (str(prior.get('REPORTING', '')) != str(source_row.get('REPORTING', '')) or str(prior.get('NONREPORTING', '')) != str(source_row.get('NONREPORTING', ''))))
            if reporting_status_conflict:
                conflict = True
        if same:
            cross_source_duplicates += 1
        if conflict:
            conflicting_rows += 1
        if timestamp_difference:
            timestamp_differences += 1
        if reporting_status_conflict:
            reporting_status_conflicts += 1

    unique_records = max(0, len(rows) - exact_duplicates - cross_source_duplicates - conflicting_rows)
    return {
        'uniqueRecords': unique_records,
        'duplicateRecords': exact_duplicates + cross_source_duplicates,
        'conflictingRecords': conflicting_rows,
        'reportingStatusConflicts': reporting_status_conflicts,
        'differentTimestampsForMatchedRecords': timestamp_differences,
        'unmatchedRecords': unmatched_rows,
        'matchedByAuthoritativeIdentifier': matched_rows,
        'recordsRequiringManualReview': len(manual_review_rows),
        'duplicateIdentifiers': repeated_identifiers,
        'repeatedSubstationPlantCombinations': sum(1 for count in combo_counts.values() if count > 1),
        'additionalRowsInRepeatedSubstationPlantCombinations': sum(count - 1 for count in combo_counts.values() if count > 1),
        'identifierFields': list(id_fields),
    }


def communication_summary(rows):
    all_health = {'reporting_healthy': 0, 'reporting_weak_signal': 0, 'non_reporting': 0, 'unknown': 0}
    reporting_values, status_values = {}, {}
    inactivity = {'Normal · <90 days': 0, 'Watch · 90–179 days': 0, 'Warning · 180–364 days': 0, 'Critical · 365+ days': 0, 'Unknown': 0}
    invalid_timestamps = invalid_system_timestamps = invalid_reporting = flag_inconsistencies = invalid_signals = 0
    weak_signal = missing_signal = 0
    missing_plant = missing_meter = 0
    exact_rows = set()
    duplicates = 0
    latest_by_asset = {}
    for original in rows:
        row = normalize_communication(original)
        category = row['COMMUNICATION_HEALTH']; all_health[category] += 1
        reporting_values[str(row.get('REPORTING', '') or '(blank)')] = reporting_values.get(str(row.get('REPORTING', '') or '(blank)'), 0) + 1
        signal_status = str(row.get('SIGNALSTATUS', '') or '(blank)')
        status_values[signal_status] = status_values.get(signal_status, 0) + 1
        weak_signal += signal_status.lower() == 'weak'
        missing_signal += not str(row.get('SIGNAL', '')).strip()
        if not any(str(row.get(key, '')).strip() for key in ('SSWEGID', 'WEGNAME', 'plantId', 'plantID', 'id')): missing_plant += 1
        if not str(row.get('METERNO', '')).strip(): missing_meter += 1
        try:
            signal = float(row.get('SIGNAL'))
            invalid_signals += not 0 <= signal <= 99
        except (ValueError, TypeError):
            invalid_signals += bool(str(row.get('SIGNAL', '')).strip())
        raw_date = str(row.get('LASTUPDATEDRTC', '')).strip()
        invalid_timestamps += bool(raw_date and not row.get('LASTUPDATEDRTC_ISO'))
        raw_system_date = str(row.get('SYSTEMRTC', '')).strip()
        invalid_system_timestamps += bool(raw_system_date and not row.get('SYSTEMRTC_ISO'))
        reporting_flag = str(row.get('REPORTING', '')).strip()
        nonreporting_flag = str(row.get('NONREPORTING', '')).strip()
        invalid_reporting += bool(reporting_flag and reporting_flag not in ('0', '1'))
        flag_inconsistencies += reporting_flag in ('0', '1') and nonreporting_flag in ('0', '1') and (reporting_flag == '1') == (nonreporting_flag == '1')
        asset_key = str(row.get('SSWEGID') or row.get('plantId') or row.get('plantID') or row.get('recordId') or row.get('id') or '')
        asset_key = asset_key or json.dumps(original, ensure_ascii=False, sort_keys=True)
        observed = str(row.get('LASTUPDATEDRTC_ISO') or row.get('observedAt') or row.get('SYSTEMRTC_ISO') or row.get('SYSTEMRTC') or '')
        if asset_key not in latest_by_asset or observed >= latest_by_asset[asset_key][0]:
            latest_by_asset[asset_key] = (observed, row)
        exact = json.dumps(original, ensure_ascii=False, sort_keys=True)
        if exact in exact_rows: duplicates += 1
        exact_rows.add(exact)
    health = {'reporting_healthy': 0, 'reporting_weak_signal': 0, 'non_reporting': 0, 'unknown': 0}
    for _, row in latest_by_asset.values():
        health[communication_health(row)] += 1
        try:
            days = int(float(row.get('NONREPORTINGDAYS')))
            band = 'Normal · <90 days' if days < 90 else 'Watch · 90–179 days' if days < 180 else 'Warning · 180–364 days' if days < 365 else 'Critical · 365+ days'
        except (ValueError, TypeError):
            band = 'Unknown'
        inactivity[band] += 1
    return {'totalRecords': len(rows), 'currentAssetCount': len(latest_by_asset), 'healthCounts': health, 'allRecordHealthCounts': all_health,
            'reportingCount': sum(health[k] for k in ('reporting_healthy', 'reporting_weak_signal')),
            'nonReportingCount': health['non_reporting'], 'weakSignalCount': health['reporting_weak_signal'],
            'unknownCount': health['unknown'], 'reportingValues': reporting_values, 'signalStatusCounts': status_values,
            'inactivityDistribution': inactivity, 'invalidTimestampRecords': invalid_timestamps,
            'invalidSystemTimestampRecords': invalid_system_timestamps, 'invalidReportingValues': invalid_reporting,
            'reportingFlagInconsistencies': flag_inconsistencies,
            'invalidSignalRecords': invalid_signals, 'missingSignalRecords': missing_signal,
            'missingPlantIdentifiers': missing_plant, 'missingMeterIdentifiers': missing_meter,
            'duplicateSourceRows': duplicates,
            'criticalInactivityCount': inactivity['Critical · 365+ days'],
            'sourceSystemDates': sorted({row.get('SYSTEMRTC_ISO', '')[:10] for row in map(normalize_communication, rows) if row.get('SYSTEMRTC_ISO')})}


def seed_communications_if_empty(db):
    if db.execute('SELECT COUNT(*) FROM communication_records').fetchone()[0] or not COMMUNICATION_SEED_PATH.exists():
        return
    rows = parse_xlsx(COMMUNICATION_SEED_PATH.read_bytes())
    import_communication_rows(db, rows, 'Active_Airtel_Sims.xlsx', 'manual_import')


def seed_inactive_communications_if_missing(db):
    already_seeded = db.execute("SELECT 1 FROM ingestion_batches WHERE source_name='Inactive_Airtel_Sims.xlsx' LIMIT 1").fetchone()
    if already_seeded or not INACTIVE_COMMUNICATION_SEED_PATH.exists():
        return
    rows = parse_xlsx(INACTIVE_COMMUNICATION_SEED_PATH.read_bytes())
    if rows:
        import_communication_rows(db, rows, 'Inactive_Airtel_Sims.xlsx', 'manual_import')


def load_json(path):
    with open(path, encoding='utf-8') as stream:
        return json.load(stream)


def norm(record, key):
    return str(record.get(key) or '').strip().lstrip("'").strip()


def seed_if_empty(db):
    if db.execute('SELECT COUNT(*) FROM sim_inventory').fetchone()[0] or not SEED_PATH.exists():
        return
    seed = load_json(SEED_PATH)
    summary = seed.get('summary', {})
    records = seed.get('records', [])
    timestamp = summary.get('importedAt') or now()
    source = summary.get('sourceFilename') or 'initial-sim-inventory.csv'
    with db:
        for row in records:
            sim_no = norm(row, 'SIM_NO') or norm(row, 'SIM_IMSI')
            if not sim_no:
                continue
            db.execute('''INSERT OR IGNORE INTO sim_inventory
              (sim_no, sim_imsi, mobile_number, sim_status, record_json, source_type, source_name, ingested_at)
              VALUES (?, ?, ?, ?, ?, 'csv_import', ?, ?)''',
              (sim_no, norm(row, 'SIM_IMSI'), norm(row, 'MOBILE_NUMBER'), norm(row, 'SIM_STATUS'), json.dumps(row, ensure_ascii=False), source, timestamp))
        db.execute('''INSERT INTO ingestion_batches
          (source_type, source_name, imported_at, total_source_rows, inserted_records, duplicate_records, conflict_records, rejected_records, details_json)
          VALUES ('csv_import', ?, ?, ?, ?, ?, 0, ?, ?)''',
          (source, timestamp, len(records), summary.get('validRecords', len(records)), summary.get('duplicateRecords', 0), summary.get('rejectedRecords', 0), json.dumps(summary, ensure_ascii=False)))


def public_record(dbrow):
    record = json.loads(dbrow['record_json'])
    record.pop('APN1', None)
    record.pop('IP_ADDRESS1', None)
    record['SOURCE_TYPE'] = dbrow['source_type']
    record['SOURCE_NAME'] = dbrow['source_name']
    record['INGESTED_AT'] = dbrow['ingested_at']
    record['SIM_INVENTORY_KEY'] = hashlib.sha256(str(dbrow['sim_no']).encode('utf-8')).hexdigest()
    return record


def inventory_summary(db):
    records = [json.loads(row['record_json']) for row in db.execute('SELECT record_json FROM sim_inventory')]
    status_counts = {}
    for row in db.execute('SELECT sim_status, COUNT(*) count FROM sim_inventory GROUP BY sim_status'):
        status_counts[row['sim_status'] or '(blank)'] = row['count']
    mobile_counts = {}
    sim_counts = {}
    imsi_counts = {}
    for row in records:
        mobile = norm(row, 'MOBILE_NUMBER')
        sim = norm(row, 'SIM_NO')
        imsi = norm(row, 'SIM_IMSI')
        if mobile: mobile_counts[mobile] = mobile_counts.get(mobile, 0) + 1
        if sim: sim_counts[sim] = sim_counts.get(sim, 0) + 1
        if imsi: imsi_counts[imsi] = imsi_counts.get(imsi, 0) + 1
    batches = db.execute("SELECT * FROM ingestion_batches WHERE source_type='csv_import' ORDER BY id DESC LIMIT 1").fetchone()
    latest = dict(batches) if batches else {}
    details = json.loads(latest.pop('details_json', '{}')) if latest else {}
    summary = {
        'sourceFilename': latest.get('source_name', 'Database inventory'),
        'importedAt': latest.get('imported_at', ''),
        'totalSourceRows': sum(1 for row in db.execute('SELECT sim_no FROM sim_inventory')),
        'validRecords': sum(bool(norm(row, 'SIM_NO') or norm(row, 'SIM_IMSI')) for row in records),
        'insertedRecords': latest.get('inserted_records', 0),
        'duplicateRecords': latest.get('duplicate_records', 0),
        'conflictRecords': latest.get('conflict_records', 0),
        'rejectedRecords': latest.get('rejected_records', 0),
        'missingIdentifiers': {
            'simNumber': sum(not norm(row, 'SIM_NO') for row in records),
            'imsi': sum(not norm(row, 'SIM_IMSI') for row in records),
            'mobileNumber': sum(not norm(row, 'MOBILE_NUMBER') for row in records),
        },
        'duplicateSimNumbers': sum(value > 1 for value in sim_counts.values()),
        'repeatedImsiValues': sum(value > 1 for value in imsi_counts.values()),
        'repeatedMobileNumbers': sum(value > 1 for value in mobile_counts.values()),
        'distinctMobileNumbers': len(mobile_counts),
        'largestMobileNumberGroupSize': max(mobile_counts.values(), default=0),
        'statusCounts': status_counts,
        'invalidDates': {
            'activationDate': sum(invalid_date(row.get('ACTIVATION_DATE')) for row in records),
            'onboardingDate': sum(invalid_date(row.get('ONBOARDING_DATE')) for row in records),
        },
        'statusDateInconsistencies': {
            'activatedMissingActivationDate': sum(norm(row, 'SIM_STATUS') == 'ACTIVATED' and not norm(row, 'ACTIVATION_DATE') for row in records),
            'availableWithActivationDate': sum(norm(row, 'SIM_STATUS') == 'AVAILABLE' and bool(norm(row, 'ACTIVATION_DATE')) for row in records),
        },
    }
    summary.update({key: value for key, value in details.items() if key not in summary})
    return summary


def invalid_date(value):
    value = str(value or '').strip().lstrip('\t')
    if not value: return False
    import re
    match = re.search(r'-(\d{4})\b', value)
    return not match or int(match.group(1)) < 1900 or int(match.group(1)) > datetime.now().year + 1


def get_dashboard(db, include_inventory=True):
    sims = [public_record(row) for row in db.execute('SELECT * FROM sim_inventory ORDER BY sim_no')] if include_inventory else []
    plants = []
    for row in db.execute('SELECT * FROM plants ORDER BY district, plant_id'):
        item = json.loads(row['payload_json'])
        item.update({'id': row['plant_id'], 'provider': row['provider'], 'district': row['district'], 'type': row['technology'], 'capacityMw': row['capacity_mw'], 'sourceName': row['source_name'], 'updatedAt': row['updated_at']})
        plants.append(item)
    comms = []
    full_communication_rows = []
    for row in db.execute('SELECT * FROM communication_records ORDER BY observed_at DESC, received_at DESC LIMIT 10000'):
        item = json.loads(row['payload_json'])
        for key in list(item):
            if re.sub(r'[^A-Z0-9]', '', key.upper()) in ('SIMIP', 'SIMNO', 'SIMNUMBER', 'SIMIMSI', 'MOBILENUMBER', 'IPADDRESS1', 'APN1'):
                item.pop(key, None)
        mapping = resolve_station_district(db, item.get('SUBSTATIONNAME', ''))
        item.update({'recordId': row['record_id'], 'simNo': '', 'simInventoryKey': hashlib.sha256(str(row['matched_sim_no']).encode('utf-8')).hexdigest() if row['matched_sim_no'] else '', 'plantId': row['plant_id'], 'observedAt': row['observed_at'], 'communicationStatus': row['communication_status'], 'generationMwh': row['generation_mwh'], 'reportedMw': row['reported_mw'], 'simMatched': bool(row['matched_sim_no']), 'sourceType': row['source_type'], 'sourceName': row['source_name'], 'receivedAt': row['received_at'], **mapping})
        comms.append(item)
        full_communication_rows.append(item)
    status_counts = inventory_summary(db)['statusCounts']
    communication_rows = [json.loads(row['payload_json']) for row in db.execute('SELECT payload_json FROM communication_records')]
    communication_stats = communication_summary(communication_rows)
    communication_stats['simMatchedRecords'] = db.execute('SELECT COUNT(*) FROM communication_records WHERE matched_sim_no IS NOT NULL').fetchone()[0]
    communication_stats['simUnmatchedRecords'] = communication_stats['totalRecords'] - communication_stats['simMatchedRecords']
    communication_stats['conflictRecords'] = db.execute('SELECT COUNT(*) FROM communication_record_conflicts').fetchone()[0]
    communication_stats['simMatchMethod'] = 'unique exact SIMIP ↔ inventory IP_ADDRESS1 match; address hidden from dashboard responses'
    district_stats = {}
    for item in full_communication_rows:
        district = item.get('district')
        if not district:
            continue
        stats = district_stats.setdefault(district, {'district': district, 'substationCount': 0,
            'activeCommunicationRecords': 0, 'inactiveCommunicationRecords': 0, 'totalCommunicationRecords': 0,
            'reportingRecords': 0, 'nonReportingRecords': 0, 'weakSignalRecords': 0,
            'inactivityCategories': {'Normal': 0, 'Watch': 0, 'Warning': 0, 'Critical': 0, 'Unknown': 0},
            'installedMw': 0.0})
        stats['totalCommunicationRecords'] += 1
        source = str(item.get('sourceName') or '')
        stats['activeCommunicationRecords'] += source == 'Active_Airtel_Sims.xlsx'
        stats['inactiveCommunicationRecords'] += source == 'Inactive_Airtel_Sims.xlsx'
        stats['reportingRecords'] += str(item.get('REPORTING', '')).strip() == '1'
        stats['nonReportingRecords'] += str(item.get('REPORTING', '')).strip() == '0'
        stats['weakSignalRecords'] += communication_health(item) == 'reporting_weak_signal'
        try:
            days = int(float(item.get('NONREPORTINGDAYS')))
            category = 'Normal' if days < 90 else 'Watch' if days < 180 else 'Warning' if days < 365 else 'Critical'
        except (ValueError, TypeError): category = 'Unknown'
        stats['inactivityCategories'][category] += 1
        try: stats['installedMw'] += float(item.get('INSTALLEDMW', item.get('INSMW')) or 0)
        except (ValueError, TypeError): pass
    for district, stats in district_stats.items():
        stats['substationCount'] = db.execute('''SELECT COUNT(DISTINCT normalized_name) FROM station_district_mappings
          WHERE verification_status='verified' AND district=?''', (district,)).fetchone()[0]

    mapping_rows = [dict(row) for row in db.execute('SELECT * FROM station_district_mappings ORDER BY station_name COLLATE NOCASE')]
    mapping_counts = {}
    unknown_station_names = {}
    for item in full_communication_rows:
        station = str(item.get('SUBSTATIONNAME') or '').strip()
        if not station:
            continue
        key = normalize_station_name(station)
        mapping_counts.setdefault(key, {'count': 0, 'sources': {}, 'originalNames': set()})
        mapping_counts[key]['count'] += 1
        mapping_counts[key]['sources'][str(item.get('sourceName') or 'unknown')] = mapping_counts[key]['sources'].get(str(item.get('sourceName') or 'unknown'), 0) + 1
        mapping_counts[key]['originalNames'].add(station)
        if not db.execute('SELECT 1 FROM station_district_mappings WHERE normalized_name=? LIMIT 1', (key,)).fetchone():
            unknown_station_names.setdefault(key, {'stationName': station, 'sourceRecordCount': 0, 'sourceFiles': {}, 'reason': 'No mapping row exists in district mapping.numbers.'})
            unknown_station_names[key]['sourceRecordCount'] += 1
            source_name = str(item.get('sourceName') or 'unknown')
            unknown_station_names[key]['sourceFiles'][source_name] = unknown_station_names[key]['sourceFiles'].get(source_name, 0) + 1
    for mapping in mapping_rows:
        counts = mapping_counts.get(mapping['normalized_name'], {'count': 0, 'sources': {}, 'originalNames': set()})
        mapping['sourceRecordCount'] = counts['count']
        mapping['sourceFiles'] = counts['sources']
        mapping['sourceRecordNames'] = sorted(counts['originalNames'])
    unverified_mappings = []
    for mapping in mapping_rows:
        if mapping['verification_status'] != 'verified':
            unverified_mappings.append({**mapping, 'suggestedDistrict': mapping['suggested_district'] or None,
                'verificationStatus': mapping['verification_status'], 'sourceRecordCount': mapping['sourceRecordCount'],
                'sourceFiles': mapping['sourceFiles'], 'reason': mapping['reason'] or 'District has not been confirmed.'})
    for unknown in unknown_station_names.values():
        unverified_mappings.append({'station_name': unknown['stationName'], 'suggestedDistrict': None,
            'verificationStatus': 'unverified', 'sourceRecordCount': unknown['sourceRecordCount'],
            'sourceFiles': unknown['sourceFiles'], 'reason': unknown['reason'], 'source_name': 'communication_records'})
    latest_batches = [dict(row) for row in db.execute('SELECT * FROM ingestion_batches ORDER BY id DESC LIMIT 20')]
    for batch in latest_batches:
        details = json.loads(batch.pop('details_json') or '{}')
        batch.update(details)
    conflict_count = db.execute('SELECT COUNT(*) FROM sim_inventory_conflicts').fetchone()[0]
    timestamps = [row['receivedAt'] for row in comms[:1]] + [row['updatedAt'] for row in plants[:1]] + [b['imported_at'] for b in latest_batches[:1]]
    return {'inventoryRecords': sims, 'inventorySummary': inventory_summary(db), 'plants': plants, 'communications': comms,
            'communicationSummary': communication_stats,
            'statusCounts': status_counts, 'batches': latest_batches, 'conflictCount': conflict_count,
            'lastUpdatedAt': max(timestamps) if timestamps else None,
            'districtStats': sorted(district_stats.values(), key=lambda item: item['district'].casefold()),
            'districtMappings': mapping_rows, 'unverifiedSubstations': sorted(unverified_mappings, key=lambda item: str(item.get('station_name', '')).casefold()),
            'districtMappingSummary': {'mappingRows': len(mapping_rows), 'verifiedMappings': sum(row['verification_status'] == 'verified' for row in mapping_rows),
              'unverifiedMappings': sum(row['verification_status'] != 'verified' for row in mapping_rows),
              'mappedCommunicationRecords': sum(1 for item in full_communication_rows if item.get('district')),
              'unmappedCommunicationRecords': sum(1 for item in full_communication_rows if not item.get('district')),
              'unverifiedCommunicationRecords': sum(1 for item in full_communication_rows if not item.get('district')),
              'sourceName': 'district mapping.numbers'}}


def import_records(db, request):
    records = request.get('records') or []
    source = request.get('sourceName') or 'uploaded.csv'
    source_type = request.get('sourceType') or 'csv_import'
    timestamp = now()
    seen_sim, seen_imsi = {}, {}
    inserted = duplicates = conflicts = rejected = 0
    missing = {'simNumber': 0, 'imsi': 0, 'mobileNumber': 0}
    with db:
        for row in records:
            sim = norm(row, 'SIM_NO')
            imsi = norm(row, 'SIM_IMSI')
            mobile = norm(row, 'MOBILE_NUMBER')
            missing['simNumber'] += not bool(sim)
            missing['imsi'] += not bool(imsi)
            missing['mobileNumber'] += not bool(mobile)
            identity = sim or imsi
            if not identity:
                rejected += 1
                continue
            prior = db.execute('SELECT * FROM sim_inventory WHERE sim_no=? OR (?<>'' AND sim_imsi=?)', (identity, imsi, imsi)).fetchone()
            batch_prior = seen_sim.get(sim) if sim else None
            batch_prior = batch_prior or (seen_imsi.get(imsi) if imsi else None)
            if prior or batch_prior:
                existing = json.loads(prior['record_json']) if prior else batch_prior
                if existing == row:
                    duplicates += 1
                else:
                    conflicts += 1
                    conflict_identity = sim if prior and prior['sim_no'] == sim or batch_prior else imsi
                    conflict_type = 'SIM_NO' if conflict_identity == sim else 'SIM_IMSI'
                    db.execute('''INSERT INTO sim_inventory_conflicts
                      (identity_type, identity_value, existing_json, incoming_json, source_name, received_at)
                      VALUES (?, ?, ?, ?, ?, ?)''', (conflict_type, conflict_identity or identity, json.dumps(existing, ensure_ascii=False), json.dumps(row, ensure_ascii=False), source, timestamp))
                continue
            db.execute('''INSERT INTO sim_inventory
              (sim_no, sim_imsi, mobile_number, sim_status, record_json, source_type, source_name, ingested_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
              (identity, imsi, mobile, norm(row, 'SIM_STATUS'), json.dumps(row, ensure_ascii=False), source_type, source, timestamp))
            seen_sim[sim] = row if sim else None
            seen_imsi[imsi] = row if imsi else None
            inserted += 1
        summary = {'sourceFilename': source, 'importedAt': timestamp, 'totalSourceRows': len(records),
                   'validRecords': len(records)-rejected, 'insertedRecords': inserted,
                   'duplicateRecords': duplicates, 'conflictRecords': conflicts, 'rejectedRecords': rejected,
                   'missingIdentifiers': missing}
        db.execute('''INSERT INTO ingestion_batches
          (source_type, source_name, imported_at, total_source_rows, inserted_records, duplicate_records, conflict_records, rejected_records, details_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)''',
          (source_type, source, timestamp, len(records), inserted, duplicates, conflicts, rejected, json.dumps(summary, ensure_ascii=False)))
    return summary


def ingest_live(db, request):
    source = request.get('sourceName') or 'live-ingestion-api'
    plants, communications = request.get('plants') or [], request.get('communicationRecords') or []
    timestamp = now()
    inserted_comms = duplicate_comms = rejected = 0
    with db:
        for item in plants:
            plant_id = str(item.get('plantId') or item.get('id') or '').strip()
            if not plant_id:
                rejected += 1
                continue
            capacity = item.get('capacityMw') or 0
            try: capacity = float(capacity)
            except (ValueError, TypeError): capacity = 0
            db.execute('''INSERT INTO plants (plant_id, provider, district, technology, capacity_mw, source_name, updated_at, payload_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(plant_id) DO UPDATE SET provider=excluded.provider, district=excluded.district,
              technology=excluded.technology, capacity_mw=excluded.capacity_mw, source_name=excluded.source_name,
              updated_at=excluded.updated_at, payload_json=excluded.payload_json''',
              (plant_id, str(item.get('provider') or ''), str(item.get('district') or ''), str(item.get('type') or item.get('technology') or ''), capacity, source, timestamp, json.dumps(item, ensure_ascii=False)))
        for item in communications:
            record_id = str(item.get('recordId') or item.get('id') or '').strip()
            sim_no = str(item.get('simNo') or '').strip()
            plant_id = str(item.get('plantId') or '').strip()
            observed = str(item.get('observedAt') or '').strip()
            if not record_id or not observed or not (sim_no or plant_id):
                rejected += 1
                continue
            try: generation = float(item['generationMwh']) if item.get('generationMwh') is not None else None
            except (ValueError, TypeError): generation = None
            try: reported_mw = float(item.get('reportedMw', item.get('REPORTEDMW'))) if item.get('reportedMw', item.get('REPORTEDMW')) not in (None, '') else None
            except (ValueError, TypeError): reported_mw = None
            cur = db.execute('''INSERT OR IGNORE INTO communication_records
              (record_id, sim_no, plant_id, observed_at, communication_status, generation_mwh, reported_mw, matched_sim_no, source_type, source_name, received_at, payload_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?)''',
              (record_id, sim_no, plant_id, observed, str(item.get('communicationStatus') or ''), generation,
               reported_mw,
               sim_no if sim_no and db.execute('SELECT 1 FROM sim_inventory WHERE sim_no=?', (sim_no,)).fetchone() else None,
               source, timestamp, json.dumps(item, ensure_ascii=False)))
            if cur.rowcount: inserted_comms += 1
            else: duplicate_comms += 1
        batch_details = {'plantsUpdated': len(plants), 'communicationRecordsInserted': inserted_comms, 'communicationDuplicates': duplicate_comms}
        db.execute('''INSERT INTO ingestion_batches
          (source_type, source_name, imported_at, total_source_rows, inserted_records, duplicate_records, conflict_records, rejected_records, details_json)
          VALUES ('live', ?, ?, ?, ?, ?, 0, ?, ?)''',
          (source, timestamp, len(plants)+len(communications), len(plants)+inserted_comms, duplicate_comms, rejected, json.dumps(batch_details)))
    return {'sourceName': source, 'receivedAt': timestamp, 'plantsUpdated': len(plants),
            'communicationRecordsInserted': inserted_comms, 'communicationDuplicates': duplicate_comms, 'rejectedRecords': rejected}


def main():
    request = json.load(sys.stdin)
    db = connect()
    action = request.get('action')
    if action == 'dashboard': result = get_dashboard(db, request.get('includeInventory', False))
    elif action == 'import': result = {'summary': import_records(db, request), **get_dashboard(db)}
    elif action == 'import_communications':
        communication_rows = parse_xlsx(base64.b64decode(request.get('fileBase64', '')))
        if not communication_rows or not ('SSWEGID' in communication_rows[0] or 'SUBSTATIONNAME' in communication_rows[0]):
            raise ValueError('Workbook needs communication columns including SSWEGID or SUBSTATIONNAME.')
        result = {'summary': import_communication_rows(db, communication_rows, request.get('sourceName') or 'communication-records.xlsx', 'manual_import'), **get_dashboard(db)}
    elif action == 'ingest': result = {'summary': ingest_live(db, request), **get_dashboard(db)}
    elif action == 'confirm_station_district': result = {'summary': update_station_district_mapping(db, request), **get_dashboard(db)}
    else: raise ValueError('Unknown database action')
    print(json.dumps(result, ensure_ascii=False))
    db.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(json.dumps({'error': str(error)}), file=sys.stderr)
        sys.exit(1)
