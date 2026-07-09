/**
 * ui.js
 * -----------------------------------------------------------------------
 * Generic UI plumbing that isn't specific to Boolean logic: toolbar text
 * insertion, toast notifications, theme switching, undo/redo history,
 * example expressions, and a random-expression generator.
 * ------------------------------------------------------------------- */

(function () {
'use strict';

const EXAMPLE_EXPRESSIONS = [
  { label: 'Simple OR', expr: 'A+B' },
  { label: 'Simple AND', expr: 'AB' },
  { label: 'NOT', expr: "A'" },
  { label: 'Grouped OR-AND', expr: '(A+B)C' },
  { label: 'Nested groups', expr: "(A+B')(CD+E)" },
  { label: 'Two groups', expr: "(A+B)(C+D')" },
  { label: 'XOR with AND', expr: '(A\u2295B)C' },
  { label: "De Morgan's classic", expr: "(A+B+C)'" },
  { label: 'Absorption demo', expr: 'A+AB' },
  { label: 'Consensus demo', expr: "A+A'B" },
  { label: 'Half adder sum', expr: 'A\u2295B' },
  { label: 'Half adder carry', expr: 'AB' },
  { label: 'Full adder sum', expr: "A\u2295B\u2295C" },
  { label: 'Majority function', expr: 'AB+BC+AC' },
  { label: 'XNOR equality', expr: 'A\u2299B' }
];

/* --------------------------------- Toasts --------------------------------- */

let toastContainer = null;
function toast(message, type = 'info', duration = 3600) {
  if (!toastContainer) {
    toastContainer = document.getElementById('toast-container');
  }
  if (!toastContainer) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-icon" aria-hidden="true">${toastIcon(type)}</span><span class="toast-msg">${escapeHtmlUI(message)}</span>`;
  toastContainer.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, duration);
}
function toastIcon(type) {
  return { success: '\u2713', error: '\u26A0', info: '\u2139', warning: '\u26A0' }[type] || '\u2139';
}
function escapeHtmlUI(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

/* --------------------------------- Theme --------------------------------- */

function initTheme() {
  const saved = localStorageSafeGet('boolcircuit-theme');
  const preferred = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  setTheme(preferred);
}
function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorageSafeSet('boolcircuit-theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
}
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  setTheme(cur === 'light' ? 'dark' : 'light');
}
// Artifacts / sandboxed contexts sometimes block localStorage; fail gracefully.
function localStorageSafeGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function localStorageSafeSet(key, val) { try { localStorage.setItem(key, val); } catch (e) { /* noop */ } }

/* ------------------------------ Toolbar insertion ------------------------------ */

function insertAtCursor(textarea, text) {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const before = textarea.value.slice(0, start);
  const after = textarea.value.slice(end);
  textarea.value = before + text + after;
  const newPos = start + text.length;
  textarea.focus();
  textarea.setSelectionRange(newPos, newPos);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function backspaceAtCursor(textarea) {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  if (start !== end) {
    textarea.value = textarea.value.slice(0, start) + textarea.value.slice(end);
    textarea.setSelectionRange(start, start);
  } else if (start > 0) {
    textarea.value = textarea.value.slice(0, start - 1) + textarea.value.slice(start);
    textarea.setSelectionRange(start - 1, start - 1);
  }
  textarea.focus();
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

/* -------------------------------- Undo/Redo -------------------------------- */

class HistoryStack {
  constructor(initial = '') {
    this.stack = [initial];
    this.index = 0;
    this.suppress = false;
  }
  push(value) {
    if (this.suppress) return;
    if (this.stack[this.index] === value) return;
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(value);
    this.index = this.stack.length - 1;
  }
  undo() {
    if (this.index > 0) this.index--;
    return this.stack[this.index];
  }
  redo() {
    if (this.index < this.stack.length - 1) this.index++;
    return this.stack[this.index];
  }
  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.stack.length - 1; }
}

/* --------------------------------- Random --------------------------------- */

function randomExpression() {
  const varsPool = ['A', 'B', 'C', 'D'];
  const nVars = 2 + Math.floor(Math.random() * 3); // 2-4 vars
  const vars = varsPool.slice(0, nVars);
  const ops = ['+', '', '\u2295']; // '' = juxtaposition AND

  function randAtom() {
    const v = vars[Math.floor(Math.random() * vars.length)];
    return Math.random() < 0.35 ? v + "'" : v;
  }
  function randGroup(depth) {
    const termCount = 2 + Math.floor(Math.random() * 2);
    const parts = [];
    for (let i = 0; i < termCount; i++) {
      if (depth > 0 && Math.random() < 0.4) {
        parts.push('(' + randGroup(depth - 1) + ')');
      } else {
        parts.push(randAtom());
      }
    }
    const op = ops[Math.floor(Math.random() * ops.length)];
    return parts.join(op === '' ? '' : op);
  }
  return randGroup(1);
}

/* ------------------------------- ARIA / misc ------------------------------- */

function announce(msg) {
  const region = document.getElementById('aria-live-region');
  if (region) region.textContent = msg;
}

window.BoolUI = {
  EXAMPLE_EXPRESSIONS, toast, initTheme, setTheme, toggleTheme,
  insertAtCursor, backspaceAtCursor, HistoryStack, randomExpression, announce
};

})();
