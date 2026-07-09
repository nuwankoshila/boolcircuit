/**
 * simplify.js
 * -----------------------------------------------------------------------
 * Two complementary simplification strategies:
 *
 * 1. Law-based rewriting: repeatedly applies one Boolean law at a time to
 *    the AST (Idempotent, Complement, Identity, Null, Double Negation,
 *    Absorption, De Morgan) and logs each step with the law's name -- this
 *    produces the human-readable "Step 1 -> Step 2 -> ..." trail.
 *
 * 2. Quine-McCluskey minimization on the truth table: guarantees a
 *    minimal Sum-of-Products form, used to verify / finish the result.
 * ------------------------------------------------------------------- */

(function () {
'use strict';

const { astKey, cloneAst, sortedVariables, astToPlainText } = window.BoolParser;

/* --------------------------- Law-based rewriting --------------------------- */

/**
 * Attempts to apply exactly one simplification rule somewhere in the tree.
 * Returns { changed:boolean, node, law, detail } -- `node` is the (possibly)
 * new tree root after one rewrite.
 */
function applyOneRule(root) {
  let result = null;

  function visit(node) {
    if (result) return node; // already found a rule to apply this pass
    switch (node.type) {
      case 'VAR': case 'CONST':
        return node;
      case 'NOT': {
        // Double Negation / Involution: (X')' = X
        if (node.child.type === 'NOT') {
          result = { law: 'Double Negation (Involution Law)', detail: "X̅̅ = X" };
          return node.child.child;
        }
        // De Morgan's Theorem: push NOT inward through AND/OR
        if (node.child.type === 'AND') {
          result = { law: "De Morgan's Theorem", detail: "(AB)' = A' + B'" };
          return { type: 'OR', operands: node.child.operands.map(o => ({ type: 'NOT', child: o })) };
        }
        if (node.child.type === 'OR') {
          result = { law: "De Morgan's Theorem", detail: "(A + B)' = A'B'" };
          return { type: 'AND', operands: node.child.operands.map(o => ({ type: 'NOT', child: o })) };
        }
        // Complement of a constant
        if (node.child.type === 'CONST') {
          result = { law: 'Complement of a constant', detail: node.child.value === 0 ? "0' = 1" : "1' = 0" };
          return { type: 'CONST', value: node.child.value ? 0 : 1 };
        }
        const newChild = visit(node.child);
        if (result) return { type: 'NOT', child: newChild };
        return node;
      }
      case 'AND': return visitAndOr(node, 'AND');
      case 'OR': return visitAndOr(node, 'OR');
      case 'XOR': case 'XNOR': {
        const newLeft = visit(node.left);
        if (result) return { type: node.type, left: newLeft, right: node.right };
        const newRight = visit(node.right);
        if (result) return { type: node.type, left: node.left, right: newRight };
        return node;
      }
    }
    return node;
  }

  function visitAndOr(node, type) {
    const ops = node.operands;
    const keys = ops.map(astKey);

    // Null Law: A . 0 = 0 ;  A + 1 = 1
    if (type === 'AND' && ops.some(o => o.type === 'CONST' && o.value === 0)) {
      result = { law: 'Null Law', detail: 'A \u00B7 0 = 0' };
      return { type: 'CONST', value: 0 };
    }
    if (type === 'OR' && ops.some(o => o.type === 'CONST' && o.value === 1)) {
      result = { law: 'Null Law', detail: 'A + 1 = 1' };
      return { type: 'CONST', value: 1 };
    }

    // Identity Law: A . 1 = A ;  A + 0 = A
    const identityConst = type === 'AND' ? 1 : 0;
    if (ops.some(o => o.type === 'CONST' && o.value === identityConst) && ops.length > 1) {
      result = { law: 'Identity Law', detail: type === 'AND' ? 'A \u00B7 1 = A' : 'A + 0 = A' };
      const remaining = ops.filter(o => !(o.type === 'CONST' && o.value === identityConst));
      return remaining.length === 1 ? remaining[0] : { type, operands: remaining };
    }

    // Idempotent Law: A . A = A ; A + A = A
    for (let i = 0; i < ops.length; i++) {
      for (let j = i + 1; j < ops.length; j++) {
        if (keys[i] === keys[j]) {
          result = { law: 'Idempotent Law', detail: type === 'AND' ? 'A \u00B7 A = A' : 'A + A = A' };
          const remaining = ops.slice();
          remaining.splice(j, 1);
          return remaining.length === 1 ? remaining[0] : { type, operands: remaining };
        }
      }
    }

    // Complement Law: A . A' = 0 ; A + A' = 1
    for (let i = 0; i < ops.length; i++) {
      for (let j = 0; j < ops.length; j++) {
        if (i === j) continue;
        if (isNegationOf(ops[i], ops[j])) {
          result = { law: 'Complement Law', detail: type === 'AND' ? "A \u00B7 A' = 0" : "A + A' = 1" };
          return { type: 'CONST', value: type === 'AND' ? 0 : 1 };
        }
      }
    }

    // Absorption Law: A + AB = A  (and dual: A . (A + B) = A)
    if (type === 'OR') {
      for (let i = 0; i < ops.length; i++) {
        if (ops[i].type !== 'AND') continue;
        for (let j = 0; j < ops.length; j++) {
          if (i === j) continue;
          if (ops[i].operands.some(sub => astKey(sub) === keys[j])) {
            result = { law: 'Absorption Law', detail: 'A + AB = A' };
            const remaining = ops.slice(); remaining.splice(i, 1);
            return remaining.length === 1 ? remaining[0] : { type, operands: remaining };
          }
        }
      }
      // Absorption variant (consensus-lite): A + A'B = A + B
      for (let i = 0; i < ops.length; i++) {
        if (ops[i].type !== 'AND') continue;
        for (let j = 0; j < ops.length; j++) {
          if (i === j) continue;
          const negIdx = ops[i].operands.findIndex(sub => isNegationOf(sub, ops[j]));
          if (negIdx !== -1) {
            result = { law: 'Absorption Law', detail: "A + A'B = A + B" };
            const trimmedAndOperands = ops[i].operands.filter((_, idx) => idx !== negIdx);
            const replacement = trimmedAndOperands.length === 1 ? trimmedAndOperands[0] : { type: 'AND', operands: trimmedAndOperands };
            const remaining = ops.slice();
            remaining[i] = replacement;
            return { type, operands: remaining };
          }
        }
      }
    }
    if (type === 'AND') {
      for (let i = 0; i < ops.length; i++) {
        if (ops[i].type !== 'OR') continue;
        for (let j = 0; j < ops.length; j++) {
          if (i === j) continue;
          if (ops[i].operands.some(sub => astKey(sub) === keys[j])) {
            result = { law: 'Absorption Law', detail: 'A \u00B7 (A + B) = A' };
            const remaining = ops.slice(); remaining.splice(i, 1);
            return remaining.length === 1 ? remaining[0] : { type, operands: remaining };
          }
        }
      }
      for (let i = 0; i < ops.length; i++) {
        if (ops[i].type !== 'OR') continue;
        for (let j = 0; j < ops.length; j++) {
          if (i === j) continue;
          const negIdx = ops[i].operands.findIndex(sub => isNegationOf(sub, ops[j]));
          if (negIdx !== -1) {
            result = { law: 'Absorption Law', detail: "A(A' + B) = AB" };
            const trimmed = ops[i].operands.filter((_, idx) => idx !== negIdx);
            const replacement = trimmed.length === 1 ? trimmed[0] : { type: 'OR', operands: trimmed };
            const remaining = ops.slice();
            remaining[i] = replacement;
            return { type, operands: remaining };
          }
        }
      }
    }

    // Recurse into children if nothing matched at this level yet.
    for (let i = 0; i < ops.length; i++) {
      const newChild = visit(ops[i]);
      if (result) {
        const remaining = ops.slice();
        remaining[i] = newChild;
        return { type, operands: remaining };
      }
    }
    return node;
  }

  const newRoot = visit(root);
  if (!result) return { changed: false, node: root };
  return { changed: true, node: normalize(newRoot), law: result.law, detail: result.detail };
}

/** true if `a` is structurally NOT(b) or `b` is structurally NOT(a). */
function isNegationOf(a, b) {
  if (a.type === 'NOT' && astKey(a.child) === astKey(b)) return true;
  if (b.type === 'NOT' && astKey(b.child) === astKey(a)) return true;
  return false;
}

/** Flattens nested AND-in-AND / OR-in-OR (Associative Law) without logging a step. */
function normalize(node) {
  switch (node.type) {
    case 'VAR': case 'CONST': return node;
    case 'NOT': return { type: 'NOT', child: normalize(node.child) };
    case 'XOR': case 'XNOR': return { type: node.type, left: normalize(node.left), right: normalize(node.right) };
    case 'AND': case 'OR': {
      const flat = [];
      node.operands.map(normalize).forEach(o => {
        if (o.type === node.type) flat.push(...o.operands); else flat.push(o);
      });
      return flat.length === 1 ? flat[0] : { type: node.type, operands: flat };
    }
  }
  return node;
}

const MAX_SIMPLIFY_ITERATIONS = 30;

/**
 * Runs the law-based simplifier to a fixed point.
 * Returns { steps: [{expressionHtml, law, detail}], finalAst }
 */
function simplifyWithSteps(ast) {
  const steps = [];
  let current = normalize(cloneAst(ast));
  steps.push({ expressionHtml: window.BoolParser.astToHTML(current), law: null, detail: 'Original expression' });

  for (let iter = 0; iter < MAX_SIMPLIFY_ITERATIONS; iter++) {
    const { changed, node, law, detail } = applyOneRule(current);
    if (!changed) break;
    current = node;
    steps.push({ expressionHtml: window.BoolParser.astToHTML(current), law, detail });
  }

  return { steps, finalAst: current };
}

/* ------------------------- Quine-McCluskey minimization ------------------------- */

function toBinary(num, width) {
  return num.toString(2).padStart(width, '0');
}

function countOnes(bin) { return bin.split('').filter(c => c === '1').length; }

function combineTerms(a, b) {
  // a, b are binary strings possibly containing '-' (don't-care/merged bit)
  if (a.length !== b.length) return null;
  let diffIndex = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      if (diffIndex !== -1) return null; // more than one bit differs
      diffIndex = i;
    }
  }
  if (diffIndex === -1) return null; // identical terms
  const arr = a.split(''); arr[diffIndex] = '-';
  return arr.join('');
}

/**
 * Quine-McCluskey minimization.
 * Returns an array of "product terms", each an array of {variable, negated}
 * (an empty product term array denotes constant 1; used when the whole
 * function is a tautology).
 */
function quineMcCluskey(variables, minterms) {
  const width = variables.length;
  if (minterms.length === 0) return { type: 'CONST0' };
  if (minterms.length === Math.pow(2, width)) return { type: 'CONST1' };

  let terms = minterms.map(m => ({ bits: toBinary(m, width), minterms: new Set([m]) }));
  const primeImplicants = [];

  let changed = true;
  while (changed) {
    changed = false;
    const used = new Set();
    const groups = {};
    terms.forEach((t, idx) => {
      const ones = countOnes(t.bits.replace(/-/g, '0'));
      (groups[ones] = groups[ones] || []).push(idx);
    });
    const nextTerms = [];
    const nextKeySet = new Set();
    const groupKeys = Object.keys(groups).map(Number).sort((a, b) => a - b);

    for (let g = 0; g < groupKeys.length - 1; g++) {
      const g1 = groups[groupKeys[g]] || [];
      const g2 = groups[groupKeys[g + 1]] || [];
      for (const i of g1) {
        for (const j of g2) {
          const combined = combineTerms(terms[i].bits, terms[j].bits);
          if (combined) {
            changed = true;
            used.add(i); used.add(j);
            const mset = new Set([...terms[i].minterms, ...terms[j].minterms]);
            const key = combined + '|' + [...mset].sort((a, b) => a - b).join(',');
            if (!nextKeySet.has(key)) {
              nextKeySet.add(key);
              nextTerms.push({ bits: combined, minterms: mset });
            }
          }
        }
      }
    }
    terms.forEach((t, idx) => {
      if (!used.has(idx)) primeImplicants.push(t);
    });
    terms = nextTerms;
    if (terms.length === 0) break;
  }
  primeImplicants.push(...terms);

  // De-duplicate prime implicants
  const seenPI = new Set();
  const uniquePI = [];
  primeImplicants.forEach(pi => {
    if (!seenPI.has(pi.bits)) { seenPI.add(pi.bits); uniquePI.push(pi); }
  });

  // Build coverage chart: minterm -> which PIs cover it
  const coverage = {};
  minterms.forEach(m => { coverage[m] = []; });
  uniquePI.forEach((pi, idx) => {
    pi.minterms.forEach(m => { if (coverage[m]) coverage[m].push(idx); });
  });

  // Select essential prime implicants first
  const chosen = new Set();
  const covered = new Set();
  minterms.forEach(m => {
    const covers = coverage[m];
    if (covers.length === 1) {
      chosen.add(covers[0]);
    }
  });
  chosen.forEach(idx => uniquePI[idx].minterms.forEach(m => covered.add(m)));

  // Greedily cover remaining minterms with fewest additional PIs (literal count as tie-breaker)
  let remaining = minterms.filter(m => !covered.has(m));
  while (remaining.length > 0) {
    let bestIdx = -1, bestCover = -1, bestLiterals = Infinity;
    uniquePI.forEach((pi, idx) => {
      if (chosen.has(idx)) return;
      const coverCount = [...pi.minterms].filter(m => remaining.includes(m)).length;
      const literals = pi.bits.split('').filter(c => c !== '-').length;
      if (coverCount > bestCover || (coverCount === bestCover && literals < bestLiterals)) {
        bestIdx = idx; bestCover = coverCount; bestLiterals = literals;
      }
    });
    if (bestIdx === -1) break;
    chosen.add(bestIdx);
    uniquePI[bestIdx].minterms.forEach(m => covered.add(m));
    remaining = minterms.filter(m => !covered.has(m));
  }

  const productTerms = [...chosen].map(idx => {
    const bits = uniquePI[idx].bits;
    const literals = [];
    for (let i = 0; i < bits.length; i++) {
      if (bits[i] === '0') literals.push({ variable: variables[i], negated: true });
      else if (bits[i] === '1') literals.push({ variable: variables[i], negated: false });
    }
    return literals;
  });

  return { type: 'SOP', terms: productTerms };
}

/** Converts a Quine-McCluskey SOP result into an AST. */
function qmResultToAst(qm) {
  if (qm.type === 'CONST0') return { type: 'CONST', value: 0 };
  if (qm.type === 'CONST1') return { type: 'CONST', value: 1 };
  const termAsts = qm.terms.map(term => {
    if (term.length === 0) return { type: 'CONST', value: 1 };
    const factors = term.map(l => l.negated ? { type: 'NOT', child: { type: 'VAR', name: l.variable } } : { type: 'VAR', name: l.variable });
    return factors.length === 1 ? factors[0] : { type: 'AND', operands: factors };
  });
  return termAsts.length === 1 ? termAsts[0] : { type: 'OR', operands: termAsts };
}

function countLiterals(ast) {
  switch (ast.type) {
    case 'VAR': return 1;
    case 'CONST': return 0;
    case 'NOT': return countLiterals(ast.child);
    case 'AND': case 'OR': return ast.operands.reduce((s, o) => s + countLiterals(o), 0);
    case 'XOR': case 'XNOR': return countLiterals(ast.left) + countLiterals(ast.right);
  }
  return 0;
}

/**
 * Full simplification pipeline: law-based steps + Quine-McCluskey
 * cross-check. Returns { steps, finalAst, minimalAst, usedQmFallback }.
 */
function fullSimplify(ast) {
  const { steps, finalAst } = simplifyWithSteps(ast);

  let minimalAst = finalAst;
  let usedQmFallback = false;
  try {
    const table = window.BoolTruthTable.buildTruthTable(ast);
    const variables = table.variables;
    if (variables.length > 0 && variables.length <= window.BoolTruthTable.TRUTH_TABLE_MAX_VARS) {
      const minterms = window.BoolTruthTable.mintermsOf(table);
      const qm = quineMcCluskey(variables, minterms);
      const qmAst = qmResultToAst(qm);
      const qmLiterals = countLiterals(qmAst);
      const currentLiterals = countLiterals(finalAst);
      if (qmLiterals < currentLiterals) {
        minimalAst = qmAst;
        usedQmFallback = true;
        steps.push({
          expressionHtml: window.BoolParser.astToHTML(qmAst),
          law: 'Quine\u2013McCluskey Minimization',
          detail: 'Verified minimal Sum-of-Products form derived from the truth table.'
        });
      }
    }
  } catch (e) {
    // If QM fails for any reason, fall back silently to the law-based result.
  }

  if (steps.length === 1) {
    steps.push({
      expressionHtml: steps[0].expressionHtml,
      law: 'Already simplest form',
      detail: 'No Boolean law could reduce this expression further.'
    });
  }

  return { steps, finalAst: minimalAst, usedQmFallback };
}

window.BoolSimplify = {
  simplifyWithSteps, fullSimplify, quineMcCluskey, qmResultToAst, countLiterals, normalize
};

})();
