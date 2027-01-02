import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

test('guest tickets persist locally across reloads during a failed session check', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const store = new Map();
  const calls = [];
  async function boot() {
    // Exercise the real client event handlers without a DOM dependency.
    const nodes = {};
    function element() {
      return {
        value: '', children: [], elements: {title: {}, description: {}, priority: {}, status: {}},
        append(...items) { this.children.push(...items); },
        replaceChildren() { this.children = []; },
        reset() {}, close() {}, showModal() {},
      };
    }
    await runInNewContext(source, {
      crypto, confirm: () => true,
      document: {
        getElementById: id => nodes[id] ??= element(),
        querySelectorAll: () => [], createElement: element,
      },
      localStorage: {getItem: k => store.get(k), setItem: (k, v) => store.set(k, v)},
      FormData: class { constructor(data) { return Object.entries(data); } },
      fetch: async (path, options) => {
        calls.push([path, options.method]);
        return Response.json({error: 'Temporarily unavailable'}, {status: 503});
      },
    });
    assert.equal(nodes.identity.textContent, 'Guest workspace');
    return nodes;
  }
  const save = (page, title) => page.ticketForm.onsubmit({
    target: {title, description: '', priority: 'Normal', status: 'Open'},
    submitter: {}, preventDefault() {},
  });
  let page = await boot();
  const initial = page.list.children.length;
  page.newBtn.onclick();
  await save(page, 'Local ticket');
  page = await boot();
  assert.equal(page.list.children.length, initial + 1);
  page.list.children[0].onclick();
  assert.equal(page.ticketForm.elements.title.value, 'Local ticket');
  await save(page, 'Updated ticket');
  page = await boot();
  page.list.children[0].onclick();
  assert.equal(page.ticketForm.elements.title.value, 'Updated ticket');
  await page.deleteBtn.onclick();
  page = await boot();
  assert.equal(page.list.children.length, initial);
  assert.deepEqual(calls, Array(4).fill(['/api/auth', 'GET']));
});
