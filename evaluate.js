/**
 * evaluate.js
 * -----------------------------------------------------------------------
 * Evaluates a Boolean AST (see parser.js) against a variable assignment.
 * ------------------------------------------------------------------- */

(function () {
'use strict';

function evaluateAst(node, values) {
  switch (node.type) {
    case 'VAR': return values[node.name] ? 1 : 0;
    case 'CONST': return node.value;
    case 'NOT': return evaluateAst(node.child, values) ? 0 : 1;
    case 'AND': return node.operands.every(o => evaluateAst(o, values)) ? 1 : 0;
    case 'OR': return node.operands.some(o => evaluateAst(o, values)) ? 1 : 0;
    case 'XOR': return (evaluateAst(node.left, values) ^ evaluateAst(node.right, values));
    case 'XNOR': return (evaluateAst(node.left, values) ^ evaluateAst(node.right, values)) ? 0 : 1;
    default: throw new Error('Unknown node type: ' + node.type);
  }
}

window.BoolEvaluate = { evaluateAst };

})();
