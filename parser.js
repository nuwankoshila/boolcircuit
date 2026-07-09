/**
 * parser.js
 * -----------------------------------------------------------------------
 * Tokenizes and parses Boolean expressions into an Abstract Syntax Tree
 * (AST), and provides helpers for turning an AST back into a readable
 * string (including proper overbar notation for NOT).
 *
 * Grammar (precedence low -> high):
 *   orExpr   := andExpr ( ('+' | '^' | 'xnor') andExpr )*
 *   andExpr  := notExpr ( ('.' | '*')? notExpr )*      // juxtaposition = AND
 *   notExpr  := ('!' | '~') notExpr | atom ("'")*
 *   atom     := VAR | CONST | '(' orExpr ')'
 *
 * AST node shapes:
 *   { type:'VAR',  name:'A' }
 *   { type:'CONST', value:0|1 }
 *   { type:'NOT',  child: Node }
 *   { type:'AND',  operands: [Node, ...] }   // n-ary
 *   { type:'OR',   operands: [Node, ...] }   // n-ary
 *   { type:'XOR',  left: Node, right: Node } // binary, left-associative chain
 *   { type:'XNOR', left: Node, right: Node } // binary, left-associative chain
 * ------------------------------------------------------------------- */

(function () {
'use strict';

class BoolSyntaxError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'BoolSyntaxError';
    this.position = position;
  }
}

/* ------------------------------ Tokenizer ------------------------------ */

const TOKEN = {
  VAR: 'VAR',
  CONST: 'CONST',
  AND: 'AND',
  OR: 'OR',
  XOR: 'XOR',
  XNOR: 'XNOR',
  PREFIX_NOT: 'PREFIX_NOT',
  POSTFIX_NOT: 'POSTFIX_NOT',
  LPAREN: 'LPAREN',
  RPAREN: 'RPAREN',
  EOF: 'EOF'
};

function tokenize(input) {
  const tokens = [];
  let i = 0;
  const n = input.length;

  const wordAt = (word) => input.substr(i, word.length).toUpperCase() === word;

  while (i < n) {
    const ch = input[i];

    if (/\s/.test(ch)) { i++; continue; }

    // Multi-character keywords (checked before single letters so that
    // "XNOR" isn't parsed as variables X, N, O, R).
    if (wordAt('XNOR') && !isLetterAt(input, i + 4)) {
      tokens.push({ type: TOKEN.XNOR, pos: i });
      i += 4; continue;
    }
    if (wordAt('XOR') && !isLetterAt(input, i + 3)) {
      tokens.push({ type: TOKEN.XOR, pos: i });
      i += 3; continue;
    }
    if (wordAt('AND') && !isLetterAt(input, i + 3)) {
      tokens.push({ type: TOKEN.AND, pos: i });
      i += 3; continue;
    }
    if (wordAt('OR') && !isLetterAt(input, i + 2)) {
      tokens.push({ type: TOKEN.OR, pos: i });
      i += 2; continue;
    }
    if (wordAt('NOT') && !isLetterAt(input, i + 3)) {
      tokens.push({ type: TOKEN.PREFIX_NOT, pos: i });
      i += 3; continue;
    }

    switch (ch) {
      case '.': case '*': case '\u00B7':
        tokens.push({ type: TOKEN.AND, pos: i }); i++; continue;
      case '+':
        tokens.push({ type: TOKEN.OR, pos: i }); i++; continue;
      case '^': case '\u2295':
        tokens.push({ type: TOKEN.XOR, pos: i }); i++; continue;
      case '\u2299': case '%':
        tokens.push({ type: TOKEN.XNOR, pos: i }); i++; continue;
      case '!': case '~':
        tokens.push({ type: TOKEN.PREFIX_NOT, pos: i }); i++; continue;
      case "'": case '\u0304': case '\u2032':
        tokens.push({ type: TOKEN.POSTFIX_NOT, pos: i }); i++; continue;
      case '(':
        tokens.push({ type: TOKEN.LPAREN, pos: i }); i++; continue;
      case ')':
        tokens.push({ type: TOKEN.RPAREN, pos: i }); i++; continue;
      case '0': case '1':
        tokens.push({ type: TOKEN.CONST, value: Number(ch), pos: i }); i++; continue;
      default:
        if (/[A-Za-z]/.test(ch)) {
          tokens.push({ type: TOKEN.VAR, name: ch.toUpperCase(), pos: i });
          i++; continue;
        }
        throw new BoolSyntaxError(`Invalid symbol "${ch}" at position ${i + 1}.`, i);
    }
  }
  tokens.push({ type: TOKEN.EOF, pos: n });
  return tokens;
}

function isLetterAt(str, idx) {
  return idx < str.length && /[A-Za-z]/.test(str[idx]);
}

/* -------------------------------- Parser -------------------------------- */

class Parser {
  constructor(tokens, original) {
    this.tokens = tokens;
    this.pos = 0;
    this.original = original;
  }

  peek() { return this.tokens[this.pos]; }
  advance() { return this.tokens[this.pos++]; }

  expect(type, msg) {
    if (this.peek().type !== type) {
      throw new BoolSyntaxError(msg || `Expected ${type} but found ${this.peek().type}.`, this.peek().pos);
    }
    return this.advance();
  }

  parse() {
    if (this.peek().type === TOKEN.EOF) {
      throw new BoolSyntaxError('The expression is empty. Type a Boolean expression such as A + B\u0305C to get started.', 0);
    }
    const node = this.parseOr();
    if (this.peek().type !== TOKEN.EOF) {
      const t = this.peek();
      if (t.type === TOKEN.RPAREN) {
        throw new BoolSyntaxError(`Unmatched ")" at position ${t.pos + 1}. Check your parentheses.`, t.pos);
      }
      throw new BoolSyntaxError(`Unexpected token near position ${t.pos + 1}.`, t.pos);
    }
    return node;
  }

  parseOr() {
    let left = this.parseAnd();
    while ([TOKEN.OR, TOKEN.XOR, TOKEN.XNOR].includes(this.peek().type)) {
      const opTok = this.advance();
      if (this.atExpressionEnd()) {
        throw new BoolSyntaxError(`Expression ends unexpectedly after an operator near position ${opTok.pos + 1}.`, opTok.pos);
      }
      const right = this.parseAnd();
      if (opTok.type === TOKEN.OR) {
        left = mergeOperands('OR', left, right);
      } else if (opTok.type === TOKEN.XOR) {
        left = { type: 'XOR', left, right };
      } else {
        left = { type: 'XNOR', left, right };
      }
    }
    return left;
  }

  parseAnd() {
    let operands = [this.parseNot()];
    while (this.startsAndOperand()) {
      if (this.peek().type === TOKEN.AND) this.advance(); // explicit AND, optional
      operands.push(this.parseNot());
    }
    if (operands.length === 1) return operands[0];
    // flatten nested AND for associative grouping
    const flat = [];
    operands.forEach(op => {
      if (op.type === 'AND') flat.push(...op.operands); else flat.push(op);
    });
    return { type: 'AND', operands: flat };
  }

  startsAndOperand() {
    const t = this.peek().type;
    return t === TOKEN.AND || t === TOKEN.VAR || t === TOKEN.CONST ||
           t === TOKEN.LPAREN || t === TOKEN.PREFIX_NOT;
  }

  parseNot() {
    if (this.peek().type === TOKEN.PREFIX_NOT) {
      const tok = this.advance();
      if (this.atExpressionEnd()) {
        throw new BoolSyntaxError(`Expected a variable or "(" after NOT near position ${tok.pos + 1}.`, tok.pos);
      }
      const child = this.parseNot();
      return this.applyPostfix({ type: 'NOT', child });
    }
    let node = this.parseAtom();
    return this.applyPostfix(node);
  }

  applyPostfix(node) {
    while (this.peek().type === TOKEN.POSTFIX_NOT) {
      this.advance();
      node = { type: 'NOT', child: node };
    }
    return node;
  }

  atExpressionEnd() {
    const t = this.peek().type;
    return t === TOKEN.EOF || t === TOKEN.RPAREN || t === TOKEN.OR ||
           t === TOKEN.XOR || t === TOKEN.XNOR || t === TOKEN.POSTFIX_NOT;
  }

  parseAtom() {
    const tok = this.peek();
    if (tok.type === TOKEN.VAR) { this.advance(); return { type: 'VAR', name: tok.name }; }
    if (tok.type === TOKEN.CONST) { this.advance(); return { type: 'CONST', value: tok.value }; }
    if (tok.type === TOKEN.LPAREN) {
      this.advance();
      const inner = this.parseOr();
      this.expect(TOKEN.RPAREN, `Missing closing ")" for the "(" opened earlier. Position ${tok.pos + 1}.`);
      return inner;
    }
    if (tok.type === TOKEN.EOF) {
      throw new BoolSyntaxError('The expression ends unexpectedly. It looks incomplete.', tok.pos);
    }
    if (tok.type === TOKEN.RPAREN) {
      throw new BoolSyntaxError(`Unexpected ")" at position ${tok.pos + 1}. Check for an extra closing parenthesis.`, tok.pos);
    }
    throw new BoolSyntaxError(`Unexpected operator at position ${tok.pos + 1}. Two operators cannot appear back-to-back.`, tok.pos);
  }
}

function mergeOperands(type, left, right) {
  const operands = [];
  if (left.type === type) operands.push(...left.operands); else operands.push(left);
  if (right.type === type) operands.push(...right.operands); else operands.push(right);
  return { type, operands };
}

/**
 * Parses a raw Boolean expression string into an AST.
 * Throws BoolSyntaxError with a beginner-friendly message on invalid input.
 */
function parseBoolExpression(raw) {
  if (raw == null || raw.trim() === '') {
    throw new BoolSyntaxError('The expression is empty. Try something like A(B+C\u0027).', 0);
  }
  // Balance check up-front for a clearer error than generic parse failure.
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '(') depth++;
    else if (raw[i] === ')') { depth--; if (depth < 0) throw new BoolSyntaxError(`Unmatched ")" at position ${i + 1}.`, i); }
  }
  if (depth > 0) throw new BoolSyntaxError('Missing closing ")" — one or more parentheses were not closed.', raw.length);

  const tokens = tokenize(raw);
  const parser = new Parser(tokens, raw);
  return parser.parse();
}

/* --------------------------- AST utility functions --------------------------- */

function getVariables(node, set = new Set()) {
  switch (node.type) {
    case 'VAR': set.add(node.name); break;
    case 'CONST': break;
    case 'NOT': getVariables(node.child, set); break;
    case 'AND': case 'OR': node.operands.forEach(o => getVariables(o, set)); break;
    case 'XOR': case 'XNOR': getVariables(node.left, set); getVariables(node.right, set); break;
  }
  return set;
}

function sortedVariables(node) {
  return Array.from(getVariables(node)).sort();
}

function cloneAst(node) {
  return JSON.parse(JSON.stringify(node));
}

/** Deep structural equality between two AST nodes (order-insensitive for AND/OR). */
function astEquals(a, b) {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'VAR': return a.name === b.name;
    case 'CONST': return a.value === b.value;
    case 'NOT': return astEquals(a.child, b.child);
    case 'AND': case 'OR': {
      if (a.operands.length !== b.operands.length) return false;
      const bCopy = b.operands.slice();
      for (const oa of a.operands) {
        const idx = bCopy.findIndex(ob => astEquals(oa, ob));
        if (idx === -1) return false;
        bCopy.splice(idx, 1);
      }
      return true;
    }
    case 'XOR': case 'XNOR':
      return astEquals(a.left, b.left) && astEquals(a.right, b.right);
  }
  return false;
}

/** Canonical string key for an AST node, used for dedupe/comparisons. */
function astKey(node) {
  switch (node.type) {
    case 'VAR': return 'V:' + node.name;
    case 'CONST': return 'C:' + node.value;
    case 'NOT': return 'N:(' + astKey(node.child) + ')';
    case 'AND': return 'A:[' + node.operands.map(astKey).sort().join(',') + ']';
    case 'OR': return 'O:[' + node.operands.map(astKey).sort().join(',') + ']';
    case 'XOR': return 'X:(' + astKey(node.left) + ',' + astKey(node.right) + ')';
    case 'XNOR': return 'Q:(' + astKey(node.left) + ',' + astKey(node.right) + ')';
  }
  return '?';
}

/* --------------------------- Display formatting --------------------------- */

const PREC = { OR: 1, XOR: 1, XNOR: 1, AND: 2, NOT: 3, ATOM: 4 };

function nodePrec(node) {
  if (node.type === 'AND') return PREC.AND;
  if (node.type === 'OR' || node.type === 'XOR' || node.type === 'XNOR') return PREC.OR;
  if (node.type === 'NOT') return PREC.NOT;
  return PREC.ATOM;
}

/**
 * Renders an AST as an HTML string using <span class="overline"> for NOT,
 * matching the required overbar notation (e.g. A' -> A with a bar on top).
 */
function astToHTML(node, parentPrec = 0) {
  let html;
  switch (node.type) {
    case 'VAR': return escapeHtml(node.name);
    case 'CONST': return String(node.value);
    case 'NOT': {
      const inner = astToHTML(node.child, 0);
      return `<span class="overline">${inner}</span>`;
    }
    case 'AND':
      html = node.operands.map(o => wrapIfNeeded(o, PREC.AND)).join('');
      return maybeParen(html, PREC.AND, parentPrec);
    case 'OR':
      html = node.operands.map(o => wrapIfNeeded(o, PREC.OR)).join(' + ');
      return maybeParen(html, PREC.OR, parentPrec);
    case 'XOR':
      html = `${wrapIfNeeded(node.left, PREC.OR)} \u2295 ${wrapIfNeeded(node.right, PREC.OR)}`;
      return maybeParen(html, PREC.OR, parentPrec);
    case 'XNOR':
      html = `${wrapIfNeeded(node.left, PREC.OR)} \u2299 ${wrapIfNeeded(node.right, PREC.OR)}`;
      return maybeParen(html, PREC.OR, parentPrec);
  }
  return '';
}

function wrapIfNeeded(node, parentPrec) {
  return astToHTML(node, parentPrec);
}

function maybeParen(html, myPrec, parentPrec) {
  return myPrec < parentPrec ? `(${html})` : html;
}

/** Plain-text (no HTML) rendering, using Ā-style combining overline characters. */
function astToPlainText(node, parentPrec = 0) {
  switch (node.type) {
    case 'VAR': return node.name;
    case 'CONST': return String(node.value);
    case 'NOT': {
      const inner = astToPlainText(node.child, 0);
      return overlineText(inner);
    }
    case 'AND': {
      const s = node.operands.map(o => plainWrap(o, PREC.AND)).join('');
      return myParen(s, PREC.AND, parentPrec);
    }
    case 'OR': {
      const s = node.operands.map(o => plainWrap(o, PREC.OR)).join(' + ');
      return myParen(s, PREC.OR, parentPrec);
    }
    case 'XOR': {
      const s = `${plainWrap(node.left, PREC.OR)} \u2295 ${plainWrap(node.right, PREC.OR)}`;
      return myParen(s, PREC.OR, parentPrec);
    }
    case 'XNOR': {
      const s = `${plainWrap(node.left, PREC.OR)} \u2299 ${plainWrap(node.right, PREC.OR)}`;
      return myParen(s, PREC.OR, parentPrec);
    }
  }
  return '';
}
function plainWrap(node, parentPrec) { return astToPlainText(node, parentPrec); }
function myParen(s, myPrec, parentPrec) { return myPrec < parentPrec ? `(${s})` : s; }

function overlineText(s) {
  // Combining overline U+0305 after every character gives a continuous bar.
  return s.split('').map(ch => ch + '\u0305').join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* eslint-disable no-unused-vars */
// Exposed globally (no module bundler is used in this project).
window.BoolParser = {
  TOKEN, tokenize, Parser, parseBoolExpression, BoolSyntaxError,
  getVariables, sortedVariables, cloneAst, astEquals, astKey,
  astToHTML, astToPlainText
};

})();
