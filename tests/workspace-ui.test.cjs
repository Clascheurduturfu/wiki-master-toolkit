const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function makeDom() {
  const byId = new Map();
  function matchSimple(node, selector) {
    if (selector.startsWith('#')) return node.id === selector.slice(1);
    if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
    if (selector === '[data-wm-compact-button]') return node.dataset.wmCompactButton !== undefined;
    return node.tagName === selector.toUpperCase();
  }
  class Node {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.attributes = {};
      this._id = '';
      this._classes = new Set();
      this._text = '';
      this.classList = {
        add: (...names) => names.filter(Boolean).forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        toggle: (n, force) => (force === undefined ? !this._classes.has(n) : force) ? this._classes.add(n) : this._classes.delete(n),
        contains: (n) => this._classes.has(n)
      };
    }
    set id(val) {
      if (this._id && byId.get(this._id) === this) byId.delete(this._id);
      this._id = String(val);
      if (this._id) byId.set(this._id, this);
    }
    get id() { return this._id; }
    set className(val) {
      this._classes = new Set(String(val || '').split(/\s+/).filter(Boolean));
    }
    get className() { return [...this._classes].join(' '); }
    set textContent(val) { this._text = String(val); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    addEventListener() {}
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === 'string') continue;
        node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }
    prepend(...nodes) {
      for (const node of [...nodes].reverse()) {
        node.remove();
        node.parentElement = this;
        this.children.unshift(node);
      }
    }
    insertBefore(node, ref) {
      node.remove();
      node.parentElement = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter(c => c !== this);
        this.parentElement = null;
      }
    }
    querySelectorAll(selector) {
      const selectors = selector.split(',').map(s => s.trim());
      const out = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (selectors.some(sel => matchSimple(child, sel))) out.push(child);
          visit(child);
        }
      };
      visit(this);
      return out;
    }
    querySelector(selector) {
      if (selector.startsWith(':scope > ')) {
        const sub = selector.slice(':scope > '.length);
        return this.children.find(c => matchSimple(c, sub)) || null;
      }
      return this.querySelectorAll(selector)[0] || null;
    }
  }
  const document = {
    documentElement: new Node('html'),
    body: new Node('body'),
    createElement: (tag) => new Node(tag),
    getElementById: (id) => {
      const node = byId.get(id);
      if (!node) return null;
      let cur = node;
      while (cur.parentElement) cur = cur.parentElement;
      return cur === document.body ? node : null;
    },
    querySelector: (selector) => document.body.querySelector(selector),
    querySelectorAll: (selector) => document.body.querySelectorAll(selector),
    addEventListener() {}
  };
  return document;
}

test('repeated workspaceUi.render() calls do not duplicate "Comprendre les prix" and clean up when legend disappears', () => {
  const document = makeDom();
  const bar = document.createElement('div');
  bar.id = 'wm-tools-bar';
  const legend = document.createElement('div');
  legend.id = 'wm-price-legend';
  document.body.append(bar, legend);

  const window = { __wmAverageFeatures: {} };
  const context = vm.createContext({
    window,
    document,
    location: { pathname: '/collection' }
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'features/workspace-ui.js'), 'utf8'), context);

  const ui = window.__wmAverageFeatures.workspaceUi.create({
    core: { VERSION: '1.1 RC1' },
    fileSync: { openDialog() {}, getStatus: () => 'Non configurée' },
    settings: { openSettings() {} },
    activity: { openMarket() {}, openAchievements() {}, renderDetailFollow() {} }
  });

  for (let i = 0; i < 5; i++) ui.render();

  const menu = bar.querySelector('.wm-tools-menu');
  const helps = menu.querySelectorAll('.wm-price-help');
  assert.equal(helps.length, 1);
  assert.equal(legend.parentElement, helps[0]);
  const support = document.getElementById('wm-support-link');
  assert.ok(support && support.parentElement === menu);
  assert.equal(support.href, 'https://buymeacoffee.com/clascheur');

  legend.remove();
  ui.render();
  assert.equal(menu.querySelectorAll('.wm-price-help').length, 0);
});

test('settings cards apply raised background on rounded .wm-settings-list rather than unrounded .wm-settings-section', () => {
  const uiCss = fs.readFileSync(path.join(ROOT, 'ui.css'), 'utf8');
  assert.doesNotMatch(uiCss, /\.wm-settings-section\s*\{[^}]*background\s*:/);
  assert.match(uiCss, /\.wm-settings-list\s*\{[^}]*background:\s*var\(--wm-raised\)/);
  assert.match(uiCss, /\.wm-settings-list\s*\{[^}]*border-radius:/);
});
