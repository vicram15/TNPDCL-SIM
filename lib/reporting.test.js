const test = require('node:test')
const assert = require('node:assert/strict')

const { buildCsvContent, normalizeRows } = require('./reporting.js')
const autoTablePlugin = require('jspdf-autotable')

test('jspdf-autotable exposes a callable autoTable export', () => {
  assert.equal(typeof autoTablePlugin.autoTable, 'function')
})

test('buildCsvContent escapes quotes correctly', () => {
  const rows = [['Plant ID', 'Provider'], ['TN-001', 'Alpha "Beta" Energy']]
  const csv = buildCsvContent(rows)

  assert.match(csv, /"TN-001"/)
  assert.match(csv, /"Alpha ""Beta"" Energy"/)
})

test('normalizeRows preserves header and row values', () => {
  const rows = [
    ['SIM ID', 'Provider', 'Status'],
    ['TN-SIM-001', 'Alpha Energy', 'Working'],
  ]

  assert.deepEqual(normalizeRows(rows), rows)
})
