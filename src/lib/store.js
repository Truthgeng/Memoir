// Feedback storage in Forge KVS. Each client is a Jira project, so every
// feedback point is stored under its project key.
import { kvs, WhereConditions } from '@forge/kvs';
import { clean } from './adf';

const PREFIX = 'fb:';
const SOURCE_PREFIX = 'src:';
export const MAX_TEXT = 400;

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const pointKey = (client, id) => `${PREFIX}${client}:${id}`;

async function queryAll(prefix) {
  const all = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) all.push(r.value);
    cursor = page.nextCursor;
  } while (cursor);
  return all;
}

/** All feedback points for one client, newest first. */
export async function listPoints(client, { currentOnly = false } = {}) {
  const all = await queryAll(`${PREFIX}${client}:`);
  all.sort((a, b) => (b.saidAt || '').localeCompare(a.saidAt || ''));
  return currentOnly ? all.filter((p) => p.status !== 'replaced') : all;
}

/** Every client that has feedback stored. */
export async function listClients() {
  const all = await queryAll(PREFIX);
  const byClient = new Map();
  for (const p of all) {
    const c = byClient.get(p.client) || { client: p.client, clientName: p.clientName, points: 0, standing: 0, last: '' };
    c.points += 1;
    if (p.kind === 'standing' && p.status !== 'replaced') c.standing += 1;
    if ((p.saidAt || '') > c.last) c.last = p.saidAt;
    byClient.set(p.client, c);
  }
  return [...byClient.values()].sort((a, b) => b.last.localeCompare(a.last));
}

export async function getPoint(client, id) {
  return kvs.get(pointKey(client, id));
}

/**
 * Save the points from one piece of feedback (a comment, a page, a pasted
 * email). Replaces what that source held before, so editing a comment
 * doesn't duplicate anything. Returns only the points that are new.
 */
export async function savePoints(sourceKey, base, points) {
  const prevRefs = (await kvs.get(`${SOURCE_PREFIX}${sourceKey}`)) || [];
  const prev = (await Promise.all(prevRefs.map((r) => getPoint(r.client, r.id)))).filter(Boolean);
  const byText = new Map(prev.map((p) => [p.text.toLowerCase(), p]));

  const refs = [];
  const added = [];
  const seen = new Set();
  for (const pt of points) {
    const text = clean(pt.text).slice(0, MAX_TEXT);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    const existing = byText.get(text.toLowerCase());
    if (existing) {
      byText.delete(text.toLowerCase());
      refs.push({ client: existing.client, id: existing.id });
      continue;
    }
    const point = {
      id: newId(),
      client: base.client,
      clientName: base.clientName || base.client,
      text,
      kind: pt.kind === 'standing' ? 'standing' : 'request',
      topic: clean(pt.topic || 'general').toLowerCase().slice(0, 30),
      issueKey: base.issueKey || null,
      issueSummary: base.issueSummary || null,
      round: base.round || null,
      loggedBy: base.loggedBy || null,
      saidAt: base.saidAt || new Date().toISOString(),
      source: base.source || null,
      sourceKey,
      status: 'current',
    };
    await kvs.set(pointKey(point.client, point.id), point);
    refs.push({ client: point.client, id: point.id });
    added.push(point);
  }
  for (const gone of byText.values()) await kvs.delete(pointKey(gone.client, gone.id));
  if (refs.length) await kvs.set(`${SOURCE_PREFIX}${sourceKey}`, refs);
  else await kvs.delete(`${SOURCE_PREFIX}${sourceKey}`);
  return added;
}

export async function updatePoint(client, id, changes) {
  const current = await getPoint(client, id);
  if (!current) return null;
  const next = { ...current, ...changes };
  await kvs.set(pointKey(client, id), next);
  return next;
}

export async function deletePoint(client, id) {
  const current = await getPoint(client, id);
  if (!current) return false;
  await kvs.delete(pointKey(client, id));
  if (current.sourceKey) {
    const refs = ((await kvs.get(`${SOURCE_PREFIX}${current.sourceKey}`)) || []).filter((r) => r.id !== id);
    if (refs.length) await kvs.set(`${SOURCE_PREFIX}${current.sourceKey}`, refs);
    else await kvs.delete(`${SOURCE_PREFIX}${current.sourceKey}`);
  }
  return true;
}

/** How many separate feedback sources an issue already has (to number rounds). */
export async function roundsOnIssue(client, issueKey) {
  const pts = await listPoints(client);
  return new Set(pts.filter((p) => p.issueKey === issueKey).map((p) => p.sourceKey)).size;
}

// Flags raised on new feedback (contradictions and repeats), kept per issue.
export async function saveFlags(client, issueKey, flags) {
  if (!issueKey) return;
  const key = `flags:${client}:${issueKey}`;
  const existing = (await kvs.get(key)) || [];
  const known = new Set(existing.map((f) => `${f.type}:${f.pointId}:${f.earlierId}`));
  const merged = [...existing, ...flags.filter((f) => !known.has(`${f.type}:${f.pointId}:${f.earlierId}`))];
  await kvs.set(key, merged.slice(-50));
}

export async function getFlags(client, issueKey) {
  return (await kvs.get(`flags:${client}:${issueKey}`)) || [];
}

export async function setFlags(client, issueKey, flags) {
  await kvs.set(`flags:${client}:${issueKey}`, flags);
}

export const cacheGet = (key) => kvs.get(`cache:${key}`);
export const cacheSet = (key, value) => kvs.set(`cache:${key}`, value);
