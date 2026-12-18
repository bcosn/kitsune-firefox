// Run with: node tests/code_editor_lines.cjs (no browser or npm dependencies).
// Issue #777: a code editor (an editable region with preformatted text, as CodeMirror's
// .cm-content) reads as its lines, each as it is, and says what of its file it has not mounted.
// A query's text field trims a line and Markdown collapses its spaces. Redaction is kept: an
// editor with sensitive text is not read this way.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const byId = new Map();
class Element {
  // nodes: strings (text nodes) and Elements, in document order. style: its computed style.
  constructor(tagName, props = {}, nodes = []) {
    const { style = {}, height = 0, ...rest } = props;
    Object.assign(this, { tagName, nodeType: 1, isConnected: true, id: '', attrs: {}, height,
      style: { display: tagName === 'BR' || tagName === 'SPAN' ? 'inline' : 'block', visibility: 'visible', ...style } }, rest);
    this.childNodes = nodes.map(node => typeof node === 'string' ? { nodeType: 3, textContent: node } : node);
    this.children = this.childNodes.filter(node => node.nodeType === 1);
    this.children.forEach(child => { child.parentElement = this; });
    if (this.id) byId.set(`#${this.id}`, this);
  }
  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  get descendants() { return this.children.flatMap(child => [child, ...child.descendants]); }
  // Editable when it or an ancestor says so, unless it says not.
  get isContentEditable() {
    return this.contentEditable === 'true' || (this.contentEditable !== 'false' && !!this.parentElement?.isContentEditable);
  }
  getAttribute(key) { return this.attrs[key] ?? null; }
  hasAttribute(key) { return key in this.attrs; }
  matches() { return false; }
  closest() { return null; }
  contains(other) { return other === this || this.descendants.includes(other); }
  querySelector(selector) { return selector === 'br' ? this.descendants.find(el => el.tagName === 'BR') || null : null; }
  querySelectorAll(selector) { return selector === '.cm-line' ? this.descendants.filter(el => el.className === 'cm-line') : []; }
  getBoundingClientRect() { return { x: 0, y: 0, width: 300, height: this.height }; }
}
const h = (tagName, props, ...nodes) => new Element(tagName, props, nodes);
const line = text => h('DIV', { className: 'cm-line', height: 20 }, ...(text ? [text] : [h('BR')]));
const gap = height => h('DIV', { className: 'cm-gap', contentEditable: 'false', height });
const pre = { whiteSpace: 'pre' };

const FILE = ['def area(width, height):', '    if not width:', '        return 0', '    return width * height', '', '',
  'def volume(area, depth):', '    if not area:', '        return 0', '    return area * depth'];
// Lines 3 to 6 of 10 are mounted: three above and four below are gaps of their height.
const mounted = h('DIV', { id: 'mounted', contentEditable: 'true', style: pre },
  gap(60), ...FILE.slice(3, 6).map(line), gap(80));
const whole = h('DIV', { id: 'whole', contentEditable: 'true', style: pre }, ...FILE.map(line));
// Text and <br> without line blocks, a line in an inline span, and spacing that is no gap.
const loose = h('DIV', { id: 'loose', contentEditable: 'true', style: { whiteSpace: 'pre-wrap' } },
  'first\n  second', h('BR'), h('SPAN', {}, '\tthird'), h('BR'), h('BR'), h('DIV', { height: 20 }, 'fifth  '),
  h('DIV', { height: 8 }), h('DIV', { height: 20 }, 'sixth', h('BR')));
// A gap among the lines: an editor can mount two ranges.
const split = h('DIV', { id: 'split', contentEditable: 'true', style: pre }, line('top'), gap(100), line('bottom'), gap(40));
const rich = h('DIV', { id: 'rich', contentEditable: 'true' }, h('P', {}, 'A ', h('B', { style: { display: 'inline' } }, 'bold'), '   claim'));
const SECRET = 'KITSUNE_FAKE_EDITOR_SECRET';
const masked = h('DIV', { id: 'masked', contentEditable: 'true', style: { ...pre, webkitTextSecurity: 'disc' } }, line(`    ${SECRET}`));
const body = h('BODY', {}, h('H1', { id: 'title' }, 'notes.py'), mounted, whole, loose, split, rich, masked);

let listener;
const context = vm.createContext({
  console, crypto: webcrypto, CSS: { escape: x => x }, setTimeout,
  Event: class { constructor(type, options) { Object.assign(this, { type }, options); } },
  HTMLInputElement: class {}, HTMLTextAreaElement: class {},
  window: { getComputedStyle: el => ({ ...el.style, getPropertyValue: () => '' }) },
  document: { body, getElementById: () => null,
    querySelector: selector => byId.get(selector) || null,
    querySelectorAll: selector => byId.has(selector) ? [byId.get(selector)]
      : selector.endsWith(' .cm-line') ? byId.get(selector.split(' ')[0]).querySelectorAll('.cm-line') : [] },
  browser: { runtime: { onMessage: { addListener: fn => { listener = fn; } }, sendMessage: () => Promise.resolve(null) } },
});
vm.runInContext(fs.readFileSync('extension/content/content.js', 'utf8'), context);
const send = msg => new Promise(resolve => listener(msg, {}, resolve)).then(reply => JSON.parse(JSON.stringify(reply)));
const read = selector => send({ action: 'getMarkdown', selector });

(async () => {
  // Every line as it is: indentation, a repeated line and blank lines. Nothing is left out.
  const all = await read('#whole');
  assert.deepEqual(all, { markdown: FILE.join('\n'), length: FILE.join('\n').length, editor: { lines: 10 } });
  assert.equal(all.markdown.split('\n').filter(text => text === '        return 0').length, 2);

  // An editor that has mounted part of its file says how many lines stand before and after.
  assert.deepEqual(await read('#mounted'), { markdown: FILE.slice(3, 6).join('\n'), length: FILE.slice(3, 6).join('\n').length,
    editor: { lines: 3, partial: true, above: 3, below: 4 } });
  assert.deepEqual((await read('#split')).editor, { lines: 2, partial: true, above: 0, below: 2, between: 5 });

  // Without line blocks: a newline in the text or a <br> ends a line, a block is a line, a <br>
  // that ends a block adds none, and a short empty block is spacing, not lines left out.
  assert.deepEqual(await read('#loose'), { markdown: 'first\n  second\n\tthird\n\nfifth  \nsixth', length: 36, editor: { lines: 6 } });

  // A query's rows inside an editor carry the same coverage: their text is trimmed.
  const rows = await send({ action: 'query', selector: '#mounted .cm-line', fields: ['text'] });
  assert.deepEqual(rows.items.map(row => row.text), ['return width * height', '', '']);
  assert.deepEqual(rows.editor, { lines: 3, partial: true, above: 3, below: 4 });
  assert.equal('editor' in await send({ action: 'query', selector: '#title', fields: ['text'] }), false);

  // What is not a code editor reads as before: a rich-text editor as Markdown, the page as a whole.
  assert.deepEqual(await read('#rich'), { markdown: 'A **bold** claim', length: 16 });
  assert.equal('editor' in await send({ action: 'getMarkdown' }), false);

  // A masked editor's text is not read, by either path.
  for (const reply of [await read('#masked'), await send({ action: 'query', selector: '#masked .cm-line', fields: ['text', 'html'] })]) {
    assert.ok(!JSON.stringify(reply).includes(SECRET), JSON.stringify(reply));
    assert.equal('editor' in reply, false);
  }
  console.log('code editor lines: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
