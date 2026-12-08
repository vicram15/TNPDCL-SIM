const { jsPDF } = require('jspdf')
const autoTablePlugin = require('jspdf-autotable')
const autoTable = typeof autoTablePlugin === 'function' ? autoTablePlugin : autoTablePlugin?.autoTable

function normalizeRows(rows) {
  return Array.isArray(rows)
    ? rows.map((row) => (Array.isArray(row) ? row.map((value) => (value == null ? '' : String(value))) : []))
    : []
}

function buildCsvContent(rows) {
  return normalizeRows(rows)
    .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(','))
    .join('\n')
}

function triggerDownload(content, filename, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function downloadReport(rows, format = 'csv', filename = 'tnpdcl-report') {
  const normalizedRows = normalizeRows(rows)
  if (!normalizedRows.length) {
    return
  }

  const safeName = filename.replace(/\.[^.]+$/, '')

  if (format === 'pdf') {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' })
    const margin = 36
    const title = 'TNPDCL Operations Report'
    const recordCount = Math.max(normalizedRows.length - 1, 0)

    doc.setFillColor(17, 47, 75)
    doc.rect(0, 0, 595, 70, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFontSize(18)
    doc.text(title, margin, 34)
    doc.setFontSize(10)
    doc.text(new Date().toLocaleString('en-IN'), margin, 54)
    doc.setTextColor(25, 25, 25)
    doc.setFontSize(9)
    doc.text(`${recordCount} records included`, margin, 84)

    autoTable(doc, {
      head: [normalizedRows[0]],
      body: normalizedRows.slice(1),
      startY: 100,
      styles: {
        fontSize: 7,
        cellPadding: 4,
      },
      headStyles: {
        fillColor: [17, 47, 75],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [245, 247, 250],
      },
      margin: { left: margin, right: margin },
      tableWidth: 520,
      theme: 'grid',
    })

    doc.save(`${safeName}.pdf`)
    return
  }

  triggerDownload(buildCsvContent(normalizedRows), `${safeName}.csv`, 'text/csv;charset=utf-8')
}

module.exports = {
  normalizeRows,
  buildCsvContent,
  downloadReport,
  triggerDownload,
}
