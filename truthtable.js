/**
 * truthtable.js
 * -----------------------------------------------------------------------
 * Builds a truth table from a Boolean AST: variable list, every input
 * combination (in standard binary-counting order), and the output.
 * ------------------------------------------------------------------- */

(function () {
'use strict';

const TRUTH_TABLE_MAX_VARS = 10; // 1024 rows ceiling to keep the UI responsive

function buildTruthTable(ast) {
  const vars = window.BoolParser.sortedVariables(ast);
  if (vars.length > TRUTH_TABLE_MAX_VARS) {
    throw new Error(`Too many variables (${vars.length}). This tool supports up to ${TRUTH_TABLE_MAX_VARS} variables.`);
  }
  const rows = [];
  const rowCount = Math.pow(2, vars.length) || 1;
  for (let i = 0; i < rowCount; i++) {
    const values = {};
    vars.forEach((v, idx) => {
      const bit = (i >> (vars.length - idx - 1)) & 1;
      values[v] = bit;
    });
    const output = window.BoolEvaluate.evaluateAst(ast, values);
    rows.push({ values, output });
  }
  return { variables: vars, rows };
}

/** Returns the list of minterm indices (rows where output === 1). */
function mintermsOf(table) {
  return table.rows.reduce((acc, row, idx) => { if (row.output === 1) acc.push(idx); return acc; }, []);
}

window.BoolTruthTable = { buildTruthTable, mintermsOf, TRUTH_TABLE_MAX_VARS };

})();
