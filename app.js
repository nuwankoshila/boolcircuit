/**
 * app.js
 * -----------------------------------------------------------------------
 * Application entry point: wires the DOM to the parser / truth-table /
 * simplify / circuit modules, and owns all interactive behaviors.
 * ------------------------------------------------------------------- */

(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const els = {
    input: $('#expr-input'),
    error: $('#expr-error'),
    generateBtn: $('#btn-generate'),
    resetBtn: $('#btn-reset'),
    randomBtn: $('#btn-random'),
    exampleSelect: $('#example-select'),
    copyBtn: $('#btn-copy-expr'),
    undoBtn: $('#btn-undo'),
    redoBtn: $('#btn-redo'),
    themeToggle: $('#theme-toggle'),
    varsInfo: $('#info-variables'),
    numVarsInfo: $('#info-num-vars'),
    rowsInfo: $('#info-rows'),
    exprPreview: $('#expr-preview'),
    simplifyPanel: $('#simplify-panel'),
    simplifySteps: $('#simplify-steps'),
    truthTableWrap: $('#truth-table-wrap'),
    circuitWrap: $('#circuit-wrap'),
    gateInfoPanel: $('#gate-info-panel'),
    resultsSection: $('#results-section'),
    zoomIn: $('#zoom-in'),
    zoomOut: $('#zoom-out'),
    zoomReset: $('#zoom-reset'),
    zoomFit: $('#zoom-fit')
  };

  const history = new window.BoolUI.HistoryStack('');
  let lastAst = null;
  let lastTable = null;
  let lastSimplify = null;
  let lastCircuit = null;
  let circuitView = { scale: 1, tx: 0, ty: 0 };

  /* ------------------------------- Toolbar wiring ------------------------------- */

  $$('.toolbar-btn[data-insert]').forEach(btn => {
    btn.addEventListener('click', () => {
      window.BoolUI.insertAtCursor(els.input, btn.dataset.insert);
    });
  });
  $('#btn-clear-input')?.addEventListener('click', () => {
    els.input.value = '';
    els.input.dispatchEvent(new Event('input', { bubbles: true }));
    els.input.focus();
  });
  $('#btn-backspace-input')?.addEventListener('click', () => {
    window.BoolUI.backspaceAtCursor(els.input);
  });

  els.input.addEventListener('input', () => {
    history.push(els.input.value);
    liveValidate();
    updateUndoRedoState();
  });

  /* ------------------------------- Live preview / validation ------------------------------- */

  function liveValidate() {
    const raw = els.input.value;
    if (!raw.trim()) {
      hideError();
      els.exprPreview.innerHTML = '<span class="placeholder">Your formatted expression will appear here.</span>';
      return;
    }
    try {
      const ast = window.BoolParser.parseBoolExpression(raw);
      hideError();
      els.exprPreview.innerHTML = window.BoolParser.astToHTML(ast);
    } catch (e) {
      showError(e.message);
      els.exprPreview.innerHTML = '<span class="placeholder">Fix the error above to see a preview.</span>';
    }
  }

  function showError(msg) {
    els.error.textContent = msg;
    els.error.hidden = false;
    els.input.setAttribute('aria-invalid', 'true');
  }
  function hideError() {
    els.error.hidden = true;
    els.input.removeAttribute('aria-invalid');
  }

  /* ------------------------------- Examples / random ------------------------------- */

  window.BoolUI.EXAMPLE_EXPRESSIONS.forEach(ex => {
    const opt = document.createElement('option');
    opt.value = ex.expr;
    opt.textContent = `${ex.label} \u2014 ${ex.expr}`;
    els.exampleSelect.appendChild(opt);
  });
  els.exampleSelect.addEventListener('change', () => {
    if (!els.exampleSelect.value) return;
    setExpression(els.exampleSelect.value);
    els.exampleSelect.selectedIndex = 0;
    generate();
  });

  els.randomBtn.addEventListener('click', () => {
    setExpression(window.BoolUI.randomExpression());
    generate();
  });

  function setExpression(text) {
    els.input.value = text;
    history.push(text);
    liveValidate();
    updateUndoRedoState();
  }

  /* ------------------------------- Undo / redo ------------------------------- */

  els.undoBtn.addEventListener('click', () => {
    if (!history.canUndo()) return;
    els.input.value = history.undo();
    liveValidate();
    updateUndoRedoState();
  });
  els.redoBtn.addEventListener('click', () => {
    if (!history.canRedo()) return;
    els.input.value = history.redo();
    liveValidate();
    updateUndoRedoState();
  });
  function updateUndoRedoState() {
    els.undoBtn.disabled = !history.canUndo();
    els.redoBtn.disabled = !history.canRedo();
  }

  /* ------------------------------- Copy / reset ------------------------------- */

  els.copyBtn.addEventListener('click', async () => {
    if (!els.input.value.trim()) return;
    await window.BoolExport.copyToClipboard(els.input.value);
    window.BoolUI.toast('Expression copied to clipboard.', 'success');
  });

  els.resetBtn.addEventListener('click', () => {
    setExpression('');
    els.resultsSection.hidden = true;
    window.BoolUI.toast('Reset. Type a new expression to begin.', 'info');
  });

  /* ------------------------------- Theme ------------------------------- */

  els.themeToggle.addEventListener('click', window.BoolUI.toggleTheme);

  /* ------------------------------- Generate ------------------------------- */

  els.generateBtn.addEventListener('click', generate);
  els.input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); generate(); }
  });

  function getGateMode() {
    return $('input[name="gate-mode"]:checked')?.value || 'standard';
  }
  function getGenMode() {
    return $('input[name="gen-mode"]:checked')?.value || 'original';
  }

  function generate() {
    const raw = els.input.value;
    let ast;
    try {
      ast = window.BoolParser.parseBoolExpression(raw);
    } catch (e) {
      showError(e.message);
      window.BoolUI.toast(e.message, 'error');
      window.BoolUI.announce('Error: ' + e.message);
      return;
    }
    hideError();
    lastAst = ast;

    const loadingToast = window.BoolUI.toast('Generating truth table and circuit\u2026', 'info', 1400);

    try {
      lastTable = window.BoolTruthTable.buildTruthTable(ast);
    } catch (e) {
      window.BoolUI.toast(e.message, 'error');
      return;
    }

    const vars = lastTable.variables;
    els.varsInfo.textContent = vars.length ? vars.join(', ') : '\u2014';
    els.numVarsInfo.textContent = String(vars.length);
    els.rowsInfo.textContent = String(lastTable.rows.length);

    const genMode = getGenMode();
    let circuitAst = ast;

    if (genMode === 'simplified') {
      lastSimplify = window.BoolSimplify.fullSimplify(ast);
      circuitAst = lastSimplify.finalAst;
      renderSimplifySteps(lastSimplify.steps);
      els.simplifyPanel.hidden = false;
    } else {
      lastSimplify = null;
      els.simplifyPanel.hidden = true;
    }

    renderTruthTable(lastTable);

    try {
      lastCircuit = window.BoolCircuit.buildCircuit(circuitAst, getGateMode());
      renderCircuit(lastCircuit);
    } catch (e) {
      window.BoolUI.toast('Could not draw the circuit: ' + e.message, 'error');
    }

    els.resultsSection.hidden = false;
    window.BoolUI.announce('Truth table and circuit generated.');
    els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Regenerate circuit only (cheaper) when gate mode / generation mode changes after a first generation.
  $$('input[name="gate-mode"], input[name="gen-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (lastAst) generate();
    });
  });

  /* ------------------------------- Simplification steps ------------------------------- */

  function renderSimplifySteps(steps) {
    els.simplifySteps.innerHTML = '';
    steps.forEach((step, idx) => {
      const card = document.createElement('div');
      card.className = 'step-card';
      card.innerHTML = `
        <div class="step-index">${idx === 0 ? 'Original' : 'Step ' + idx}</div>
        <div class="step-expr">${step.expressionHtml}</div>
        ${step.law ? `<div class="step-law"><span class="law-badge">${escAttr(step.law)}</span>${step.detail ? `<span class="law-detail">${escAttr(step.detail)}</span>` : ''}</div>` : ''}
      `;
      els.simplifySteps.appendChild(card);
      if (idx < steps.length - 1) {
        const arrow = document.createElement('div');
        arrow.className = 'step-arrow';
        arrow.innerHTML = '\u2193';
        els.simplifySteps.appendChild(arrow);
      }
    });
  }
  function escAttr(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

  /* ------------------------------- Truth table ------------------------------- */

  function renderTruthTable(table) {
    const cols = [...table.variables, 'Output'];
    let html = '<table class="truth-table"><thead><tr>';
    cols.forEach(c => { html += `<th scope="col">${c === 'Output' ? c : `<span class="var-th">${c}</span>`}</th>`; });
    html += '</tr></thead><tbody>';
    table.rows.forEach((row, i) => {
      html += `<tr class="${i % 2 === 0 ? 'row-even' : 'row-odd'}">`;
      table.variables.forEach(v => { html += `<td>${row.values[v]}</td>`; });
      html += `<td class="output-cell output-${row.output}">${row.output}</td>`;
      html += '</tr>';
    });
    html += '</tbody></table>';
    els.truthTableWrap.innerHTML = html;
  }

  /* ------------------------------- Circuit rendering / interactivity ------------------------------- */

  function renderCircuit(circuit) {
    els.circuitWrap.innerHTML = `<div class="circuit-pan-area"><div class="circuit-transform">${circuit.svg}</div></div>`;
    els.gateInfoPanel.innerHTML = '<p class="placeholder">Click any gate in the diagram to inspect it.</p>';
    resetZoom();
    attachCircuitInteractivity();
  }

  function attachCircuitInteractivity() {
    const svg = $('.circuit-svg', els.circuitWrap);
    if (!svg) return;

    $$('.gate', svg).forEach(g => {
      g.addEventListener('mouseenter', () => setHighlight(g.dataset.id, true));
      g.addEventListener('mouseleave', () => setHighlight(g.dataset.id, false));
      g.addEventListener('focus', () => setHighlight(g.dataset.id, true));
      g.addEventListener('blur', () => setHighlight(g.dataset.id, false));
      g.addEventListener('click', () => showGateInfo(g.dataset.id));
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showGateInfo(g.dataset.id); } });
    });

    function setHighlight(id, on) {
      svg.querySelectorAll(`[data-id="${id}"]`).forEach(el => el.classList.toggle('active', on));
      svg.querySelectorAll(`.wire[data-target="${id}"], .wire[data-source="${id}"]`).forEach(el => el.classList.toggle('active', on));
    }

    function showGateInfo(id) {
      const node = lastCircuit.nodes.get(id);
      if (!node) return;
      const typeName = node.type === 'INPUT' ? 'Input' : node.type === 'CONST' ? 'Constant' : node.type + ' gate';
      const inputsText = node.inputs.length
        ? node.inputs.map(iid => lastCircuit.nodes.get(iid).expr || lastCircuit.nodes.get(iid).label).join(', ')
        : '\u2014';
      els.gateInfoPanel.innerHTML = `
        <h4>${escAttr(typeName)}</h4>
        <dl class="gate-info-list">
          <dt>Name</dt><dd>${escAttr(node.label)}</dd>
          <dt>Inputs</dt><dd>${escAttr(inputsText)}</dd>
          <dt>Output expression</dt><dd class="mono">${escAttr(node.expr || node.label)}</dd>
        </dl>`;
    }
  }

  /* ------------------------------- Zoom / pan ------------------------------- */

  function applyTransform() {
    const t = $('.circuit-transform', els.circuitWrap);
    if (t) t.style.transform = `translate(${circuitView.tx}px, ${circuitView.ty}px) scale(${circuitView.scale})`;
  }
  function resetZoom() {
    circuitView = { scale: 1, tx: 0, ty: 0 };
    applyTransform();
  }
  els.zoomIn.addEventListener('click', () => { circuitView.scale = Math.min(3, circuitView.scale * 1.2); applyTransform(); });
  els.zoomOut.addEventListener('click', () => { circuitView.scale = Math.max(0.25, circuitView.scale / 1.2); applyTransform(); });
  els.zoomReset.addEventListener('click', resetZoom);
  els.zoomFit.addEventListener('click', () => {
    const wrap = $('.circuit-pan-area', els.circuitWrap);
    const svg = $('.circuit-svg', els.circuitWrap);
    if (!wrap || !svg || !lastCircuit) return;
    const availW = wrap.clientWidth - 20;
    circuitView.scale = Math.max(0.25, Math.min(2, availW / lastCircuit.width));
    circuitView.tx = 0; circuitView.ty = 0;
    applyTransform();
  });

  let panning = false, panStart = { x: 0, y: 0 }, viewStart = { tx: 0, ty: 0 };
  els.circuitWrap.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.gate')) return;
    panning = true;
    panStart = { x: e.clientX, y: e.clientY };
    viewStart = { tx: circuitView.tx, ty: circuitView.ty };
    els.circuitWrap.classList.add('panning');
  });
  window.addEventListener('pointermove', (e) => {
    if (!panning) return;
    circuitView.tx = viewStart.tx + (e.clientX - panStart.x);
    circuitView.ty = viewStart.ty + (e.clientY - panStart.y);
    applyTransform();
  });
  window.addEventListener('pointerup', () => { panning = false; els.circuitWrap.classList.remove('panning'); });
  els.circuitWrap.addEventListener('wheel', (e) => {
    if (!lastCircuit) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.1 : 0.9;
    circuitView.scale = Math.max(0.25, Math.min(3, circuitView.scale * delta));
    applyTransform();
  }, { passive: false });

  /* ------------------------------- Exports ------------------------------- */

  $('#export-csv').addEventListener('click', () => {
    if (!lastTable) return warnGenerateFirst();
    window.BoolExport.exportTruthTableCSV(lastTable, els.input.value);
    window.BoolUI.toast('Truth table exported as CSV.', 'success');
  });
  $('#export-pdf').addEventListener('click', () => {
    if (!lastTable) return warnGenerateFirst();
    window.BoolExport.exportTruthTablePDF(lastTable, window.BoolParser.astToPlainText(lastAst));
    window.BoolUI.toast('Truth table exported as PDF.', 'success');
  });
  $('#export-svg').addEventListener('click', () => {
    const svg = $('.circuit-svg', els.circuitWrap);
    if (!svg) return warnGenerateFirst();
    window.BoolExport.exportCircuitSVG(svg, window.BoolParser.astToPlainText(lastAst));
    window.BoolUI.toast('Circuit exported as SVG.', 'success');
  });
  $('#export-png').addEventListener('click', () => {
    const svg = $('.circuit-svg', els.circuitWrap);
    if (!svg) return warnGenerateFirst();
    window.BoolExport.exportCircuitPNG(svg, window.BoolParser.astToPlainText(lastAst));
    window.BoolUI.toast('Circuit exported as PNG.', 'success');
  });
  $('#print-table').addEventListener('click', () => {
    const t = $('.truth-table', els.truthTableWrap);
    if (!t) return warnGenerateFirst();
    window.BoolExport.printElement(t, 'Boolean Truth Table');
  });
  $('#print-circuit').addEventListener('click', () => {
    const svg = $('.circuit-svg', els.circuitWrap);
    if (!svg) return warnGenerateFirst();
    window.BoolExport.printElement(svg, 'Logic Circuit Diagram');
  });
  function warnGenerateFirst() {
    window.BoolUI.toast('Generate a circuit first.', 'warning');
  }

  /* ------------------------------- Keyboard shortcuts ------------------------------- */

  document.addEventListener('keydown', (e) => {
    const inField = document.activeElement === els.input;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && inField) {
      e.preventDefault(); els.undoBtn.click();
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      if (inField) { e.preventDefault(); els.redoBtn.click(); }
    } else if (e.altKey && e.key.toLowerCase() === 'd') {
      e.preventDefault(); window.BoolUI.toggleTheme();
    } else if (e.key === '?' && !inField) {
      $('#shortcuts-dialog')?.showModal?.();
    }
  });

  $('#shortcuts-btn')?.addEventListener('click', () => $('#shortcuts-dialog')?.showModal?.());
  $('#shortcuts-close')?.addEventListener('click', () => $('#shortcuts-dialog')?.close?.());

  /* ------------------------------- Init ------------------------------- */

  window.BoolUI.initTheme();
  liveValidate();
  updateUndoRedoState();
})();
