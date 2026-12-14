const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('@babel/core');

const SOURCES = ['app.jsx', 'CertificateInventory.jsx'];

const elementName = (element) => element.openingElement.name.name;
const hasAttribute = (element, name) => element.openingElement.attributes
  .some((attribute) => attribute.name && attribute.name.name === name);

// JSX a child expression renders in place: an element, a fragment's children,
// `condition && <X />` and either branch of `condition ? <X /> : <Y />`.
function renderedElements(node) {
  if (!node) return [];
  switch (node.type) {
    case 'JSXElement': return [node];
    case 'JSXFragment': return node.children.flatMap(renderedElements);
    case 'JSXExpressionContainer': return renderedElements(node.expression);
    case 'LogicalExpression': return renderedElements(node.right);
    case 'ConditionalExpression': return [...renderedElements(node.consequent), ...renderedElements(node.alternate)];
    default: return [];
  }
}

function stacksWithMarginSpacedGrids(file) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const ast = babel.parseSync(source, { filename: file, babelrc: false, configFile: false, presets: ['@babel/preset-react'] });
  const problems = [];
  babel.traverse(ast, {
    JSXElement({ node }) {
      if (elementName(node) !== 'Stack' || hasAttribute(node, 'useFlexGap')) return;
      const grids = node.children.flatMap(renderedElements)
        .filter((child) => elementName(child) === 'Grid' && hasAttribute(child, 'container'));
      if (grids.length) problems.push(`${file}:${node.loc.start.line}`);
    },
  });
  return problems;
}

// Without useFlexGap, Stack spaces its children with margins that replace a Grid
// container's negative margins, so the grid is pushed right and overflows.
test('Stacks that hold a Grid container space their children with gap', () => {
  assert.deepEqual(SOURCES.flatMap(stacksWithMarginSpacedGrids), []);
});
