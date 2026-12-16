import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import {
  processComment, processPasted, processPage, briefNewIssue, issueView, resolveFlag, setTicks,
  profile, checkAgainstClient, scanStep, seedStep, clientName, flagsComment,
} from './lib/core';
import { getComment, getIssue, getPage, addComment, userCanSeeIssue } from './lib/atlassian';
import { listPoints, listClients, updatePoint, deletePoint } from './lib/store';
import { rankPoints } from './lib/match';

const log = (...a) => console.log('[memoir]', ...a);

// ======================= Product event triggers =======================

/** New deliverable: remind the team what this client always asks for. */
export async function onIssueCreated(event) {
  const key = event?.issue?.key;
  if (!key) return;
  try {
    const r = await briefNewIssue(key);
    log(`new issue ${key}: briefed=${r.posted}`);
  } catch (e) {
    log(`onIssueCreated ${key} failed: ${e.message}`);
  }
}

/** A comment marked as client feedback ("Client:", "Feedback:", "Round 2:", #client). */
export async function onComment(event) {
  const key = event?.issue?.key;
  const id = event?.comment?.id;
  if (!key || !id) return;
  try {
    const [issue, comment] = await Promise.all([getIssue(key), getComment(key, id)]);
    const r = await processComment(issue, comment);
    if (r) log(`${key}: ${r.added.length} point(s), ${r.flags.length} flag(s)`);
  } catch (e) {
    log(`onComment ${key} failed: ${e.message}`);
  }
}

/** A Confluence page labelled client-<project key> is read as a client brief. */
export async function onPage(event) {
  const id = event?.content?.id;
  if (!id) return;
  try {
    const r = await processPage(await getPage(id));
    if (r) log(`page ${id}: ${r.added.length} point(s)`);
  } catch (e) {
    log(`onPage ${id} failed: ${e.message}`);
  }
}

// ======================= UI resolvers =======================

const resolver = new Resolver();

async function myName() {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
    if (res.ok) return (await res.json()).displayName || null;
  } catch { /* ignore */ }
  return null;
}

const issueKeyOf = (context) => context?.extension?.issue?.key;
const projectKeyOf = (context) => context?.extension?.project?.key || context?.extension?.issue?.key?.split('-')[0];

/** Only people who can see the project may read or change its client memory. */
async function guardProject(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`);
  if (!res.ok) throw Object.assign(new Error('You can\'t see this project.'), { status: 403 });
}

const safe = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (e) {
    return { error: e.status === 404 || e.status === 403 ? 'You don\'t have access to this.' : e.message };
  }
};

resolver.define('panel:view', safe(async ({ context }) => issueView(issueKeyOf(context))));

resolver.define('panel:log', safe(async ({ payload, context }) => {
  const text = String(payload?.text || '').trim();
  if (text.length < 4) return { error: 'Paste what the client said first.' };
  const r = await processPasted({ issueKey: issueKeyOf(context), text, loggedBy: await myName() });
  if (r.flags.length && payload?.postComment !== false) {
    await addComment(issueKeyOf(context), flagsComment(await clientName(issueKeyOf(context).split('-')[0]), r.flags));
  }
  return { added: r.added, flags: r.flags, ai: r.ai };
}));

resolver.define('panel:resolve', safe(async ({ payload, context }) => {
  const key = issueKeyOf(context);
  await guardProject(key.split('-')[0]);
  return resolveFlag(key.split('-')[0], key, Number(payload?.idx), payload?.choice);
}));

resolver.define('panel:ticks', safe(async ({ payload, context }) => {
  if (!(await userCanSeeIssue(issueKeyOf(context)))) return { error: 'You don\'t have access to this.' };
  return { ticks: await setTicks(issueKeyOf(context), payload?.ids || []) };
}));

resolver.define('profile:get', safe(async ({ context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return profile(key);
}));

resolver.define('profile:check', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  const text = String(payload?.text || '').trim();
  if (text.length < 8) return { error: 'Paste the plan, script or brief first.' };
  return checkAgainstClient(key, text);
}));

resolver.define('profile:scan', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return scanStep(key, payload?.state || {});
}));

resolver.define('profile:seed', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return seedStep(key, payload?.state || {}, { loggedBy: await myName() });
}));

resolver.define('profile:resolve', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return resolveFlag(key, payload?.issueKey, Number(payload?.idx), payload?.choice);
}));

resolver.define('profile:setKind', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return updatePoint(key, payload?.id, { kind: payload?.kind === 'standing' ? 'standing' : 'request' });
}));

resolver.define('profile:restore', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return updatePoint(key, payload?.id, { status: 'current', replacedBy: null, replacedText: null });
}));

resolver.define('profile:delete', safe(async ({ payload, context }) => {
  const key = projectKeyOf(context);
  await guardProject(key);
  return { ok: await deletePoint(key, payload?.id) };
}));

export const handler = resolver.getDefinitions();

// ======================= Rovo actions =======================

const ISSUE_KEY = /[A-Z][A-Z0-9_]+-\d+/;

/** Work out which client (Jira project) the user means. */
async function resolveClient(payload) {
  const ctxKey = payload?.context?.jira?.projectKey;
  const raw = String(payload?.client || '').trim();
  const clients = await listClients();
  if (raw) {
    const fromIssue = raw.toUpperCase().match(ISSUE_KEY);
    if (fromIssue) return fromIssue[0].split('-')[0];
    const up = raw.toUpperCase();
    const byKey = clients.find((c) => c.client === up);
    if (byKey) return byKey.client;
    const byName = clients.find((c) => (c.clientName || '').toLowerCase().includes(raw.toLowerCase()));
    if (byName) return byName.client;
    return up.replace(/[^A-Z0-9_]/g, '');
  }
  if (ctxKey) return ctxKey;
  if (clients.length === 1) return clients[0].client;
  return null;
}

async function canSeeClient(client, payload) {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/project/${client}`);
    return res.ok;
  } catch {
    return Boolean(payload?.context?.jira?.projectKey === client);
  }
}

const brief = (pt, extra = {}) => ({
  feedback: pt.text,
  type: pt.kind === 'standing' ? 'standing preference' : 'one-off request',
  topic: pt.topic,
  said: pt.saidAt ? pt.saidAt.slice(0, 10) : null,
  deliverable: pt.issueKey ? `${pt.issueKey}${pt.issueSummary ? `: ${pt.issueSummary}` : ''}` : null,
  round: pt.round || null,
  status: pt.status === 'replaced' ? `replaced by: ${pt.replacedText || 'newer feedback'}` : 'current',
  link: pt.source?.url || null,
  ...extra,
});

async function withClient(payload, fn) {
  const client = await resolveClient(payload);
  if (!client) {
    const clients = await listClients();
    return { error: 'Which client? Name the client or Jira project.', knownClients: clients.map((c) => `${c.clientName} (${c.client})`) };
  }
  if (!(await canSeeClient(client, payload))) return { error: `You don't have access to the ${client} project.` };
  return fn(client);
}

export async function clientProfileAction(payload) {
  return withClient(payload, async (client) => {
    const pr = await profile(client);
    if (!pr.stats.points) return { client: pr.clientName, note: 'No feedback recorded for this client yet. Comments starting with "Client:" are captured automatically.' };
    return {
      client: `${pr.clientName} (${client})`,
      standingPreferences: pr.standing.map((pt) => brief(pt)),
      recentRequests: pr.recent.slice(0, 10).map((pt) => brief(pt)),
      openClashes: pr.openFlags.map((f) => ({ issue: f.issueKey, type: f.type, now: f.pointText, before: f.earlierText, why: f.reason })),
      stats: pr.stats,
    };
  });
}

export async function findFeedbackAction(payload) {
  return withClient(payload, async (client) => {
    const topic = String(payload?.topic || '').trim();
    const all = await listPoints(client);
    const picked = topic
      ? rankPoints(topic, all, { limit: 12, minScore: 0.4 }).map((r) => r.point)
      : all.slice(0, 12);
    if (!picked.length) return { client, found: 0, note: topic ? `Nothing recorded about "${topic}".` : 'No feedback recorded yet.' };
    picked.sort((a, b) => (a.saidAt || '').localeCompare(b.saidAt || ''));
    return { client, topic: topic || 'all', found: picked.length, feedback: picked.map((pt) => brief(pt)) };
  });
}

export async function checkDraftAction(payload) {
  return withClient(payload, async (client) => {
    const draft = String(payload?.draft || '').trim();
    if (draft.length < 8) return { error: 'Share the plan, script or brief to check.' };
    const r = await checkAgainstClient(client, draft);
    return {
      client,
      checkedAgainst: `${r.checked} things the client asked for`,
      aiChecked: r.ai,
      breaks: r.breaks.map((pt) => brief(pt, { why: pt.why })),
      notMentioned: (r.missing || []).map((pt) => brief(pt, { why: pt.why })),
      follows: r.follows.map((pt) => brief(pt, { why: pt.why })),
    };
  });
}

export async function checkIssueAction(payload) {
  const raw = String(payload?.issueKey || payload?.context?.jira?.issueKey || '').toUpperCase();
  const key = (raw.match(ISSUE_KEY) || [])[0];
  if (!key) return { error: 'Which Jira issue? For example ACME-12.' };
  if (!(await userCanSeeIssue(key))) return { error: `Issue ${key} doesn't exist or you can't see it.` };
  const v = await issueView(key);
  return {
    issue: key,
    client: v.clientName,
    remember: v.prefs.map((pt) => brief(pt, { why: pt.why })),
    feedbackSoFar: v.rounds.map((r) => ({ round: r.round, said: r.saidAt?.slice(0, 10), points: r.points.map((pt) => pt.text) })),
    openClashes: v.openFlags.map((f) => ({ type: f.type, now: f.pointText, before: f.earlierText, beforeOn: f.earlierIssueKey, why: f.reason })),
  };
}

export async function logFeedbackAction(payload) {
  const raw = String(payload?.issueKey || payload?.context?.jira?.issueKey || '').toUpperCase();
  const key = (raw.match(ISSUE_KEY) || [])[0];
  if (!key) return { error: 'Which deliverable (Jira issue) is this feedback for? For example ACME-12.' };
  const text = String(payload?.feedback || '').trim();
  if (text.length < 4) return { error: 'What did the client say?' };
  try {
    const r = await processPasted({ issueKey: key, text, loggedBy: await myName() });
    if (r.flags.length) await addComment(key, flagsComment(await clientName(key.split('-')[0]), r.flags));
    return {
      saved: r.added.map((pt) => ({ feedback: pt.text, type: pt.kind === 'standing' ? 'standing preference' : 'one-off request' })),
      contradictions: r.flags.filter((f) => f.type === 'contradicts').map((f) => ({ now: f.pointText, before: f.earlierText, beforeOn: f.earlierIssueKey, why: f.reason })),
      repeats: r.flags.filter((f) => f.type === 'repeats').map((f) => ({ feedback: f.pointText, firstAskedOn: f.earlierIssueKey, firstAsked: f.earlierSaidAt?.slice(0, 10) })),
    };
  } catch (e) {
    return { error: e.status === 404 ? `Issue ${key} doesn't exist or you can't see it.` : e.message };
  }
}
