// Bundles the backend with mocked Forge APIs and runs scenario tests.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '.build', 'bundle.mjs');
await build({
  entryPoints: [path.join(here, 'entry.js')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: {
    '@forge/kvs': path.join(here, 'mocks/kvs.js'), '@forge/llm': path.join(here, 'mocks/llm.js'),
    '@forge/api': path.join(here, 'mocks/api.js'), '@forge/resolver': path.join(here, 'mocks/resolver.js'),
  },
});
const m = await import(pathToFileURL(out).href + `?t=${Date.now()}`);
const { db } = m.api;
const ctxIssue = (key) => ({ extension: { issue: { key } } });
const ctxProject = (key) => ({ extension: { project: { key } } });
const adf = (...lines) => ({ type: 'doc', version: 1, content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const posted = (key) => db.posted.filter((x) => x.key === key).map((x) => JSON.stringify(x.body));
let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok -', name); };
const comment = async (key, text, author = 'Ama') => {
  const c = { id: String(++db.cseq), body: adf(...text.split('\n')), author: { displayName: author }, created: new Date().toISOString() };
  (db.comments[key] = db.comments[key] || []).push(c);
  await m.index.onComment({ issue: { key }, comment: { id: c.id } });
  return c;
};
const issue = (key, summary, description = '') => {
  db.issues[key] = { id: key, key, fields: { summary, description: adf(description), project: { key: key.split('-')[0] } } };
};

await test('feedback markers', () => {
  assert.equal(m.adfLib.markedFeedback('internal: please review'), null);
  assert.equal(m.adfLib.markedFeedback('Client: logo bigger').body, 'logo bigger');
  assert.equal(m.adfLib.markedFeedback('Round 3 feedback: music').round, 3);
});

await test('demo seed builds a believable history and catches the clash', async () => {
  let r = {};
  for (let i = 0; i < 8 && !r.done; i += 1) r = await m.resolverDefs['profile:seed']({ payload: { state: r }, context: ctxProject('NW') });
  assert.equal(r.created.length, 3);
  assert.equal(r.flags >= 2, true, `flags ${r.flags}`);
  const p = await m.resolverDefs['profile:get']({ context: ctxProject('NW') });
  assert.equal(p.clientName, 'Northwind Coffee');
  assert.equal(p.stats.standing >= 3, true);
  const newKey = r.highlight;
  const c = posted(newKey).join('\n');
  assert.match(c, /always asks for/);
  assert.match(c, /Goes against what they said before/);
  assert.match(c, /Asked for again/);
});

await test('new task gets the brief, poster skips video-only prefs', async () => {
  issue('NW-500', 'Winter poster for stores (print)', 'A2 print poster');
  await m.index.onIssueCreated({ issue: { key: 'NW-500' } });
  const c = posted('NW-500').join('\n');
  assert.match(c, /dark logo/i);
  assert.doesNotMatch(c, /captions/i);
  await m.index.onIssueCreated({ issue: { key: 'NW-500' } });
  assert.equal(posted('NW-500').length, 1, 'not briefed twice');
});

await test('comment feedback is captured, plain comments ignored', async () => {
  issue('NW-501', 'Holiday reel');
  await comment('NW-501', 'internal: render tonight');
  const before = (await m.store.listPoints('NW')).length;
  await comment('NW-501', 'Client: Can the end card logo be smaller? It feels too big.');
  const after = await m.store.listPoints('NW');
  assert.equal(after.length > before, true);
  assert.equal(after.find((x) => /smaller/.test(x.text)).round, 1);
  assert.match(posted('NW-501').join('\n'), /Goes against/);
});

await test('panel view shows prefs, rounds and open flags; resolving updates memory', async () => {
  const v = await m.resolverDefs['panel:view']({ context: ctxIssue('NW-501') });
  assert.equal(v.prefs.length >= 3, true);
  assert.equal(v.rounds.length, 1);
  const flag = v.openFlags.find((f) => f.type === 'contradicts');
  assert.ok(flag);
  await m.resolverDefs['panel:resolve']({ payload: { idx: flag.idx, choice: 'new' }, context: ctxIssue('NW-501') });
  const v2 = await m.resolverDefs['panel:view']({ context: ctxIssue('NW-501') });
  assert.equal(v2.openFlags.filter((f) => f.type === 'contradicts').length, 0);
  const old = (await m.store.listPoints('NW')).find((x) => x.id === flag.earlierId);
  assert.equal(old.status, 'replaced');
});

await test('pasted email splits into points and second round numbers correctly', async () => {
  const r = await m.resolverDefs['panel:log']({ payload: { text: 'Hi!\n- Never use the white logo\n- Make the intro 2 seconds shorter\nThanks' }, context: ctxIssue('NW-501') });
  assert.equal(r.added.length, 2);
  const pts = (await m.store.listPoints('NW')).filter((x) => x.issueKey === 'NW-501');
  assert.deepEqual([...new Set(pts.map((x) => x.round))].sort(), [1, 2]);
});

await test('check a draft finds what the client will hate', async () => {
  const r = await m.resolverDefs['profile:check']({ payload: { text: 'Open with stock coffee shots, white logo on the end card, captions on.' }, context: ctxProject('NW') });
  assert.equal(r.breaks.length >= 2, true);
  assert.equal(r.follows.length >= 1, true);
});

await test('confluence brief labelled client-nw is captured', async () => {
  db.pages['77'] = { id: '77', title: 'Northwind brand guide', _links: { webui: '/spaces/NW/pages/77' }, body: { atlas_doc_format: { value: JSON.stringify(adf('Always use our brand green, never neon colours.', 'Our tone is never corporate.')) } } };
  db.labels['77'] = ['client-nw', 'brand'];
  await m.index.onPage({ content: { id: '77' } });
  const pts = (await m.store.listPoints('NW')).filter((x) => x.source?.type === 'confluence');
  assert.equal(pts.length, 2);
  assert.equal(pts[0].kind, 'standing');
  db.labels['78'] = ['random'];
  db.pages['78'] = { ...db.pages['77'], id: '78' };
  await m.index.onPage({ content: { id: '78' } });
  assert.equal((await m.store.listPoints('NW')).filter((x) => x.source?.type === 'confluence').length, 2);
});

await test('rovo actions', async () => {
  const p = await m.index.clientProfileAction({ client: 'northwind' });
  assert.match(p.client, /Northwind/);
  assert.equal(p.standingPreferences.length >= 3, true);
  const f = await m.index.findFeedbackAction({ client: 'NW', topic: 'logo' });
  assert.equal(f.found >= 2, true);
  const d = await m.index.checkDraftAction({ context: { jira: { projectKey: 'NW' } }, draft: 'white logo end card' });
  assert.equal(d.breaks.length >= 1, true);
  const c = await m.index.checkIssueAction({ issueKey: 'https://demo.atlassian.net/browse/NW-501' });
  assert.equal(c.issue, 'NW-501');
  const l = await m.index.logFeedbackAction({ context: { jira: { issueKey: 'NW-501' } }, feedback: 'The music is too loud, we can barely hear the voiceover.' });
  assert.equal(l.repeats.length >= 1, true);
  const none = await m.index.findFeedbackAction({ client: 'NW', topic: 'zebra' });
  assert.equal(none.found, 0);
});

await test('permissions: hidden project is refused', async () => {
  db.userDenied.add('project:NW');
  const r = await m.resolverDefs['profile:get']({ context: ctxProject('NW') });
  assert.ok(r.error);
  const a = await m.index.clientProfileAction({ client: 'NW' });
  assert.ok(a.error);
  db.userDenied.delete('project:NW');
  db.userDenied.add('NW-501');
  const v = await m.resolverDefs['panel:view']({ context: ctxIssue('NW-501') });
  assert.ok(v.error);
  db.userDenied.delete('NW-501');
});

await test('AI outage still works with rules', async () => {
  globalThis.__llmDown = true;
  issue('NW-502', 'Story ad');
  await comment('NW-502', 'Client: Make the logo smaller please. Always add captions.');
  const pts = (await m.store.listPoints('NW')).filter((x) => x.issueKey === 'NW-502');
  assert.equal(pts.length, 2);
  assert.equal(pts.find((x) => /captions/.test(x.text)).kind, 'standing');
  globalThis.__llmDown = false;
});

await test('scan rebuilds memory from existing comments', async () => {
  for (const k of [...m.kvsStore.keys()]) m.kvsStore.delete(k);
  let s = {};
  for (let i = 0; i < 6 && s.phase !== 'done'; i += 1) s = await m.resolverDefs['profile:scan']({ payload: { state: s }, context: ctxProject('NW') });
  assert.equal(s.phase, 'done');
  assert.equal(s.points >= 8, true, `points ${s.points}`);
  const p = await m.resolverDefs['profile:get']({ context: ctxProject('NW') });
  assert.equal(p.stats.points, s.points);
});

console.log(`\n${passed} tests passed, ${m.llm.calls.length} model calls`);
