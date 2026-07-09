/**
 * export.js
 * -----------------------------------------------------------------------
 * Download / export / print / clipboard helpers used by the toolbar.
 * ------------------------------------------------------------------- */

(function () {
'use strict';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ------------------------------- Truth table ------------------------------- */

function truthTableToCSV(table) {
  const header = [...table.variables, 'Output'];
  const lines = [header.join(',')];
  table.rows.forEach(row => {
    const vals = table.variables.map(v => row.values[v]);
    lines.push([...vals, row.output].join(','));
  });
  return lines.join('\n');
}

function exportTruthTableCSV(table, exprPlainText) {
  const csv = truthTableToCSV(table);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `truth-table-${slugify(exprPlainText)}.csv`);
}

function exportTruthTablePDF(table, exprPlainText) {
  if (!window.jspdf) {
    window.BoolUI && window.BoolUI.toast('PDF library failed to load. Check your internet connection.', 'error');
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const marginX = 40;
  let y = 50;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Boolean Truth Table', marginX, y);
  y += 22;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`Expression: ${exprPlainText}`, marginX, y);
  y += 24;

  const cols = [...table.variables, 'Output'];
  const colWidth = Math.min(60, (515 - marginX) / cols.length);
  doc.setFont('helvetica', 'bold');
  cols.forEach((c, i) => doc.text(String(c), marginX + i * colWidth, y));
  y += 6;
  doc.setLineWidth(0.5);
  doc.line(marginX, y, marginX + colWidth * cols.length, y);
  y += 14;

  doc.setFont('helvetica', 'normal');
  table.rows.forEach(row => {
    if (y > 780) { doc.addPage(); y = 50; }
    table.variables.forEach((v, i) => doc.text(String(row.values[v]), marginX + i * colWidth, y));
    doc.text(String(row.output), marginX + table.variables.length * colWidth, y);
    y += 16;
  });

  doc.save(`truth-table-${slugify(exprPlainText)}.pdf`);
}

/* -------------------------------- Circuit -------------------------------- */

function exportCircuitSVG(svgElement, exprPlainText) {
  const clone = prepareSvgClone(svgElement);
  const serializer = new XMLSerializer();
  const svgStr = '<?xml version="1.0" standalone="no"?>\r\n' + serializer.serializeToString(clone);
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  downloadBlob(blob, `circuit-${slugify(exprPlainText)}.svg`);
}

function exportCircuitPNG(svgElement, exprPlainText) {
  const clone = prepareSvgClone(svgElement);
  const serializer = new XMLSerializer();
  const svgStr = serializer.serializeToString(clone);
  const svg64 = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgStr)));
  const vb = svgElement.viewBox.baseVal;
  const scale = 2;
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = vb.width * scale;
    canvas.height = vb.height * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--circuit-bg') || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => downloadBlob(blob, `circuit-${slugify(exprPlainText)}.png`));
  };
  img.onerror = () => window.BoolUI && window.BoolUI.toast('Could not render PNG from the circuit.', 'error');
  img.src = svg64;
}

/** Clones the live circuit SVG and inlines the current theme colors so the exported file looks right standalone. */
function prepareSvgClone(svgElement) {
  const clone = svgElement.cloneNode(true);
  const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  const cs = getComputedStyle(document.documentElement);
  styleEl.textContent = `
    .circuit-svg { background: ${cs.getPropertyValue('--circuit-bg') || '#fff'}; }
    .gate-body { fill: ${cs.getPropertyValue('--circuit-gate-fill') || '#eef3ff'}; stroke: ${cs.getPropertyValue('--circuit-gate-stroke') || '#2f6fed'}; stroke-width:2; }
    .gate-bubble { fill: ${cs.getPropertyValue('--circuit-bg') || '#fff'}; stroke: ${cs.getPropertyValue('--circuit-gate-stroke') || '#2f6fed'}; stroke-width:2; }
    .wire, .wire-stub { stroke: ${cs.getPropertyValue('--circuit-wire') || '#5b6b8c'}; stroke-width:2; fill:none; }
    .gate-extra-curve { stroke: ${cs.getPropertyValue('--circuit-gate-stroke') || '#2f6fed'}; stroke-width:2; }
    .gate-label, .output-label { font-family: 'Space Grotesk', sans-serif; font-size:13px; fill: ${cs.getPropertyValue('--circuit-text') || '#1c2637'}; }
    .input-box, .const-box { fill: ${cs.getPropertyValue('--circuit-input-fill') || '#dfe9ff'}; stroke: ${cs.getPropertyValue('--circuit-gate-stroke') || '#2f6fed'}; stroke-width:2; }
    .input-label { font-family: 'JetBrains Mono', monospace; font-size:13px; fill: ${cs.getPropertyValue('--circuit-text') || '#1c2637'}; }
  `;
  clone.insertBefore(styleEl, clone.firstChild);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return clone;
}

/* --------------------------------- Print --------------------------------- */

function printElement(el, title) {
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { window.BoolUI && window.BoolUI.toast('Please allow pop-ups to print.', 'error'); return; }
  w.document.write(`<!DOCTYPE html><html><head><title>${escapeHtmlText(title)}</title>
    <style>
      body{font-family:'Segoe UI',Arial,sans-serif;padding:24px;color:#111;}
      h1{font-size:18px;margin-bottom:16px;}
      table{border-collapse:collapse;width:100%;}
      th,td{border:1px solid #999;padding:6px 10px;text-align:center;font-size:13px;}
      th{background:#eee;}
      svg{max-width:100%;height:auto;}
    </style></head><body>
    <h1>${escapeHtmlText(title)}</h1>
    ${el.outerHTML}
    </body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => { w.print(); }, 300);
}

/* -------------------------------- Utilities -------------------------------- */

function slugify(s) {
  return String(s).replace(/[^\w]+/g, '').slice(0, 24) || 'expression';
}
function escapeHtmlText(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e2) { /* noop */ }
    ta.remove();
    return true;
  }
}

window.BoolExport = {
  exportTruthTableCSV, exportTruthTablePDF, exportCircuitSVG, exportCircuitPNG,
  printElement, copyToClipboard, truthTableToCSV
};

})();
