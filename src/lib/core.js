// Memoir's main logic.
// A client is a Jira project. Feedback comes from Jira comments marked as
// client feedback, from Confluence pages labelled client-<project key>, and
// from feedback pasted in by hand.
import {
  adfToText, clean, markedFeedback, doc, p, txt, strong, em, link, bullets, panel,
} from './adf';
import {
  siteUrl, getIssue, getComments, addComment, searchIssues, getProject, createIssue,
  getPage, listRecentPages, pageAdf, pageUrl, getPageLabels,
} from './atlassian';
import { rankPoints } from './match';
import { extractPoints, compareFeedback, relevantPreferences, checkDraft } from './ai';
import {
  listPoints, savePoints, updatePoint, roundsOnIssue, saveFlags, getFlags, setFlags,
  cacheGet, cacheSet,
} from './store';

const day = (iso) => (iso ? String(iso).slice(0, 10) : '');

const nameCache = new Map();
export async function clientName(projectKey) {
  if (nameCache.has(projectKey)) return nameCache.get(projectKey);
  let name = projectKey;
  try {
    name = (await getProject(projectKey)).name || projectKey;
  } catch { /* keep key */ }
  nameCache.set(projectKey, name);
  return name;
}

export const projectOf = (issue) => issue.fields?.project?.key || String(issue.key).split('-')[0];

export function issueText(issue) {
  return `${issue.fields?.summary || ''}\n${clean(adfToText(issue.fields?.description))}`.trim();
}

// ---------- logging feedback ----------

/** Shortlist earlier points worth comparing against the new ones. */
function shortlist(fresh, earlier, max = 25) {
  const picked = new Map();
  for (const n of fresh) {
    for (const r of rankPoints(n.text, earlier, { limit: 6, minScore: 0.6 })) picked.set(r.point.id, r.point);
    for (const o of earlier) if (o.topic === n.topic && o.topic !== 'other' && picked.size < max * 2) picked.set(o.id, o);
  }
  return [...picked.values()].slice(0, max);
}

/**
 * Save one piece of client feedback and compare it with everything the client
 * said before. Returns { added, flags, ai }.
 */
export async function logFeedback({ client, text, issueKey, issueSummary, loggedBy, saidAt, sourceKey, source, round }) {
  const name = await clientName(client);
  const { points, ai: aiExtract } = await extractPoints(text, { clientName: name, deliverable: issueSummary });
  const before = (await listPoints(client, { currentOnly: true })).filter((pt) => pt.sourceKey !== sourceKey);
  const roundNo = round || (issueKey ? (await roundsOnIssue(client, issueKey)) + 1 : null);

  const added = await savePoints(sourceKey, {
    client, clientName: name, issueKey, issueSummary, loggedBy, saidAt, source, round: roundNo,
  }, points);

  const earlier = shortlist(added, before);
  const { pairs, ai: aiCompare } = await compareFeedback(added, earlier);
  const flags = pairs.map(({ i, j, relation, reason }) => ({
    type: relation,
    pointId: added[i].id,
    pointText: added[i].text,
    earlierId: earlier[j].id,
    earlierText: earlier[j].text,
    earlierSaidAt: earlier[j].saidAt,
    earlierIssueKey: earlier[j].issueKey,
    earlierRound: earlier[j].round,
    earlierUrl: earlier[j].source?.url || '',
    reason,
    status: 'open',
    raisedAt: new Date().toISOString(),
  }));
  if (issueKey && flags.length) await saveFlags(client, issueKey, flags);
  return { added, flags, round: roundNo, ai: aiExtract && aiCompare };
}

const noDot = (t) => String(t || '').replace(/[.!?]+$/, '');

function whereSaid(f) {
  const bits = [];
  if (f.earlierIssueKey) bits.push(f.earlierIssueKey);
  if (f.earlierRound) bits.push(`round ${f.earlierRound}`);
  if (f.earlierSaidAt) bits.push(day(f.earlierSaidAt));
  return bits.join(', ');
}

/** The comment the app leaves when new feedback clashes with or repeats earlier feedback. */
export function flagsComment(name, flags) {
  const contradictions = flags.filter((f) => f.type === 'contradicts');
  const repeats = flags.filter((f) => f.type === 'repeats');
  const blocks = [p(strong(`Memoir: check this feedback from ${name} before you start.`))];
  if (contradictions.length) {
    blocks.push(p(strong('Goes against what they said before')));
    blocks.push(bullets(contradictions.map((f) => {
      const parts = [txt(`Now: "${noDot(f.pointText)}". Before (${whereSaid(f)}): "${noDot(f.earlierText)}".`)];
      if (f.reason) parts.push(txt(` ${f.reason}`));
      if (f.earlierUrl) parts.push(txt(' '), link('See earlier feedback', f.earlierUrl));
      return parts;
    })));
  }
  if (repeats.length) {
    blocks.push(p(strong('Asked for again (it may have been missed)')));
    blocks.push(bullets(repeats.map((f) => {
      const parts = [txt(`"${noDot(f.pointText)}". First asked ${whereSaid(f)}.`)];
      if (f.earlierUrl) parts.push(txt(' '), link('See earlier feedback', f.earlierUrl));
      return parts;
    })));
  }
  if (contradictions.length) blocks.push(p(em('Confirm with the client which version stands, then choose it in the Memoir panel on this issue.')));
  return doc(panel(contradictions.length ? 'warning' : 'note', ...blocks));
}

/** Handle a Jira comment: if it's marked as client feedback, log it and flag problems. */
export async function processComment(issue, comment, { post = true } = {}) {
  const marked = markedFeedback(adfToText(comment.body));
  if (!marked) return null;
  const client = projectOf(issue);
  const base = await siteUrl();
  const result = await logFeedback({
    client,
    text: marked.body,
    issueKey: issue.key,
    issueSummary: issue.fields?.summary || '',
    loggedBy: comment.author?.displayName || null,
    saidAt: comment.created,
    sourceKey: `jira-comment:${comment.id}`,
    source: { type: 'jira', title: `${issue.key}: ${issue.fields?.summary || ''}`, url: `${base}/browse/${issue.key}?focusedCommentId=${comment.id}` },
    round: marked.round,
  });
  if (post && result.flags.length) await addComment(issue.key, flagsComment(await clientName(client), result.flags));
  return result;
}

/** Feedback pasted into the panel (an email, call notes, a chat message). */
export async function processPasted({ issueKey, text, loggedBy }) {
  const issue = await getIssue(issueKey, { asUser: true });
  const client = projectOf(issue);
  const base = await siteUrl();
  const result = await logFeedback({
    client,
    text,
    issueKey: issue.key,
    issueSummary: issue.fields?.summary || '',
    loggedBy,
    saidAt: new Date().toISOString(),
    sourceKey: `pasted:${issue.key}:${Date.now()}`,
    source: { type: 'pasted', title: `Logged on ${issue.key}`, url: `${base}/browse/${issue.key}` },
  });
  return result;
}

/** A Confluence page labelled client-<project key> is treated as a brief for that client. */
export async function processPage(page, { base, labels } = {}) {
  const tags = labels || (await getPageLabels(page.id));
  const clientLabel = tags.find((l) => /^client-[a-z0-9_]+$/.test(l));
  if (!clientLabel) return null;
  const client = clientLabel.slice('client-'.length).toUpperCase();
  const adf = pageAdf(page);
  if (!adf) return null;
  return logFeedback({
    client,
    text: adfToText(adf),
    issueSummary: page.title || '',
    saidAt: page.version?.createdAt || page.createdAt,
    sourceKey: `confluence-page:${page.id}`,
    source: { type: 'confluence', title: page.title || 'Client brief', url: await pageUrl(page, base) },
  });
}

// ---------- new tasks ----------

/** The client's standing preferences that matter for this piece of work. */
export async function preferencesFor(client, work, { useAi = true } = {}) {
  const standing = (await listPoints(client, { currentOnly: true })).filter((pt) => pt.kind === 'standing');
  if (!standing.length) return { prefs: [], ai: true, total: 0 };
  const key = `prefs:${client}:${hash(work)}:${hash(standing.map((s) => s.id).join(','))}`;
  const cached = await cacheGet(key);
  if (cached) return cached;
  if (!useAi) {
    // Fast path for the panel: show every standing rule, brand rules first,
    // without waiting for the model. The brief comment uses the AI version.
    const order = (pt) => (['brand', 'logo', 'colour', 'typography', 'tone', 'imagery'].includes(pt.topic) ? 0 : 1);
    return { prefs: [...standing].sort((a, b) => order(a) - order(b)), ai: false, total: standing.length };
  }
  // Brand identity rules (logo, colours, fonts, tone, imagery) apply to almost
  // all creative work, so they always go in. The model picks among the rest.
  const ALWAYS = new Set(['brand', 'logo', 'colour', 'typography', 'tone', 'imagery']);
  const fixed = standing.filter((pt) => ALWAYS.has(pt.topic));
  const rest = standing.filter((pt) => !ALWAYS.has(pt.topic));
  const { picks, ai } = await relevantPreferences(work, rest);
  const prefs = [
    ...fixed.map((pt) => ({ ...pt, why: 'Brand rule' })),
    ...picks.map(({ j, reason }) => ({ ...rest[j], why: reason })),
  ];
  const result = { prefs, ai, total: standing.length };
  await cacheSet(key, result);
  return result;
}

/** On a new issue: remind the team what this client always asks for. */
export async function briefNewIssue(issueKey) {
  const issue = await getIssue(issueKey);
  const client = projectOf(issue);
  const done = await cacheGet(`briefed:${issueKey}`);
  if (done) return { posted: false };
  const { prefs } = await preferencesFor(client, issueText(issue));
  if (!prefs.length) return { posted: false };
  const name = await clientName(client);
  const body = doc(panel('info',
    p(strong(`Memoir: what ${name} always asks for`)),
    bullets(prefs.slice(0, 10).map((pt) => {
      const parts = [txt(pt.text)];
      const from = [pt.issueKey, day(pt.saidAt)].filter(Boolean).join(', ');
      if (from) parts.push(txt(` (${from})`));
      if (pt.source?.url) parts.push(txt(' '), link('source', pt.source.url));
      return parts;
    })),
    p(em('Open the Memoir panel on this issue to tick these off before sending the work.')),
  ));
  await addComment(issueKey, body);
  await cacheSet(`briefed:${issueKey}`, true);
  return { posted: true, count: prefs.length };
}

// ---------- the issue panel ----------

export async function issueView(issueKey) {
  const issue = await getIssue(issueKey, { asUser: true });
  const client = projectOf(issue);
  const [name, all, flags, ticks] = await Promise.all([
    clientName(client), listPoints(client), getFlags(client, issueKey), cacheGet(`ticks:${issueKey}`),
  ]);
  const { prefs, ai } = await preferencesFor(client, issueText(issue), { useAi: false });
  const onIssue = all.filter((pt) => pt.issueKey === issueKey).sort((a, b) => (a.saidAt || '').localeCompare(b.saidAt || ''));
  const rounds = [];
  for (const pt of onIssue) {
    const r = pt.round || 1;
    let group = rounds.find((g) => g.round === r);
    if (!group) { group = { round: r, saidAt: pt.saidAt, points: [] }; rounds.push(group); }
    group.points.push(pt);
  }
  rounds.sort((a, b) => a.round - b.round);
  return {
    client, clientName: name, issueKey,
    prefs, ai,
    rounds,
    openFlags: flags.map((f, idx) => ({ ...f, idx })).filter((f) => f.status === 'open'),
    ticks: ticks || [],
    totalPoints: all.length,
  };
}

/**
 * Settle a flag. For a contradiction, "new" means the client changed their
 * mind: the earlier point is marked replaced. "keep" keeps both (they apply to
 * different things). Repeats are just acknowledged.
 */
export async function resolveFlag(client, issueKey, idx, choice) {
  const flags = await getFlags(client, issueKey);
  const f = flags[idx];
  if (!f) return null;
  if (f.type === 'contradicts' && choice === 'new') {
    await updatePoint(client, f.earlierId, { status: 'replaced', replacedBy: f.pointId, replacedText: f.pointText, replacedAt: new Date().toISOString() });
  }
  if (f.type === 'contradicts' && choice === 'old') {
    await updatePoint(client, f.pointId, { status: 'replaced', replacedBy: f.earlierId, replacedText: f.earlierText, replacedAt: new Date().toISOString() });
  }
  flags[idx] = { ...f, status: 'resolved', choice, resolvedAt: new Date().toISOString() };
  await setFlags(client, issueKey, flags);
  return flags[idx];
}

export async function setTicks(issueKey, ids) {
  await cacheSet(`ticks:${issueKey}`, ids.slice(0, 50));
  return ids;
}

// ---------- client profile ----------

export async function profile(client) {
  const [name, all] = await Promise.all([clientName(client), listPoints(client)]);
  const standing = all.filter((pt) => pt.kind === 'standing' && pt.status !== 'replaced');
  const byTopic = {};
  for (const pt of standing) (byTopic[pt.topic] = byTopic[pt.topic] || []).push(pt);
  const issues = [...new Set(all.map((pt) => pt.issueKey).filter(Boolean))];
  const flagLists = await Promise.all(issues.map((k) => getFlags(client, k)));
  const openFlags = flagLists.flatMap((list, n) => list.map((f, idx) => ({ ...f, idx, issueKey: issues[n] }))).filter((f) => f.status === 'open');
  const contradictionsEver = flagLists.flat().filter((f) => f.type === 'contradicts').length;
  const repeatsEver = flagLists.flat().filter((f) => f.type === 'repeats').length;
  return {
    client, clientName: name,
    standing, byTopic,
    recent: all.filter((pt) => pt.kind === 'request').slice(0, 40),
    replaced: all.filter((pt) => pt.status === 'replaced'),
    openFlags,
    stats: { points: all.length, standing: standing.length, deliverables: issues.length, contradictionsEver, repeatsEver },
  };
}

/** Check a plan, script or brief against what the client asked for. */
export async function checkAgainstClient(client, draft) {
  const current = await listPoints(client, { currentOnly: true });
  const standing = current.filter((pt) => pt.kind === 'standing');
  const related = rankPoints(draft, current.filter((pt) => pt.kind === 'request'), { limit: 15, minScore: 0.6 }).map((r) => r.point);
  const pool = [...standing, ...related].slice(0, 40);
  const { results, ai } = await checkDraft(draft, pool);
  return {
    breaks: results.filter((r) => r.verdict === 'breaks').map((r) => ({ ...pool[r.j], why: r.reason })),
    missing: results.filter((r) => r.verdict === 'missing').map((r) => ({ ...pool[r.j], why: r.reason })),
    follows: results.filter((r) => r.verdict === 'follows').map((r) => ({ ...pool[r.j], why: r.reason })),
    checked: pool.length,
    ai,
  };
}

// ---------- scan existing work ----------

/** Read existing comments and labelled pages, a step at a time. */
export async function scanStep(client, state = {}) {
  const s = { phase: 'jira', issues: 0, pages: 0, points: 0, flags: 0, ...state };
  const started = Date.now();
  if (s.phase === 'jira') {
    try {
      const jql = `project = "${client}" AND (comment ~ "client" OR comment ~ "feedback" OR comment ~ "round") ORDER BY created ASC`;
      const data = await searchIssues(jql, { fields: 'summary,project', maxResults: 5, nextPageToken: s.token });
      const list = data.issues || [];
      let i = s.offset || 0;
      for (; i < list.length; i += 1) {
        for (const comment of await getComments(list[i].key)) {
          const r = await processComment(list[i], comment, { post: false });
          if (r) { s.points += r.added.length; s.flags += r.flags.length; }
        }
        s.issues += 1;
        if (Date.now() - started > 12000) { i += 1; break; }
      }
      if (i < list.length) { s.offset = i; return s; }
      s.offset = 0;
      s.token = data.nextPageToken;
      if (!s.token || data.isLast || s.issues >= 150) { s.phase = 'confluence'; s.token = undefined; }
    } catch (e) {
      s.jiraError = e.message;
      s.phase = 'confluence';
    }
    return s;
  }
  if (s.phase === 'confluence') {
    try {
      const { pages, cursor, base } = await listRecentPages({ limit: 25, cursor: s.cursor });
      for (const page of pages) {
        const labels = await getPageLabels(page.id).catch(() => []);
        if (labels.includes(`client-${client.toLowerCase()}`)) {
          const r = await processPage(page, { base, labels });
          if (r) s.points += r.added.length;
        }
        s.pages += 1;
      }
      s.cursor = cursor;
      if (!cursor || s.pages >= 150) s.phase = 'done';
    } catch (e) {
      s.confluenceError = e.message;
      s.phase = 'done';
    }
  }
  return s;
}

// ---------- demo data ----------

const DEMO = [
  {
    summary: 'Spring launch: 30s Instagram reel',
    description: 'Vertical reel announcing the spring menu. Product shots, logo end card, upbeat music.',
    feedback: [
      { daysAgo: 40, text: 'Client: Love the energy! A few things:\n- Make the logo bigger on the end card\n- Music is too loud, we can barely hear the voiceover\n- Please always use our dark logo on light backgrounds, never the white one\n- No stock photos ever, only our own product shots' },
      { daysAgo: 33, text: 'Round 2: Much better. Can the first 3 seconds be faster? People scroll past. Also add captions, most people watch on mute. We want captions on every video from now on.' },
    ],
  },
  {
    summary: 'Summer menu poster (A2 print)',
    description: 'Poster for the stores with the summer drinks. Print, A2, CMYK.',
    feedback: [
      { daysAgo: 20, text: 'Client feedback: Use our brand green (#1F5D3A), not the bright green. Keep the headline short, max 5 words. Our tone is warm and friendly, never corporate.' },
    ],
  },
];
const DEMO_NEW = {
  summary: 'Autumn launch: 30s TikTok video',
  description: 'Vertical video for the autumn drinks. Fast cuts, logo end card, voiceover and music.',
  feedback: { text: 'Client: Looks great. Make the logo smaller on the end card, it feels too big. And the music is too loud again, we can barely hear the voiceover.' },
};

async function issueTypeId(projectKey) {
  const project = await getProject(projectKey);
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  return (types.find((t) => /task/i.test(t.name)) || types[0])?.id;
}

/**
 * Create a small, believable client history in a project so the app can be
 * tried in two minutes: two past deliverables with feedback, then a new one
 * whose feedback contradicts and repeats earlier feedback.
 * Runs one deliverable per call so each call stays inside the time limit.
 * state: { step, created[] }
 */
export async function seedStep(projectKey, state = {}, { loggedBy = 'Account manager' } = {}) {
  const s = { step: 0, created: [], ...state };
  const typeId = await issueTypeId(projectKey);
  if (!typeId) throw new Error('This project has no issue type to create tasks with.');
  const base = await siteUrl();
  const now = Date.now();
  const mk = async (spec) => {
    const res = await createIssue({
      project: { key: projectKey },
      issuetype: { id: typeId },
      summary: spec.summary,
      description: doc(p(txt(spec.description))),
    });
    s.created.push(res.key);
    return res.key;
  };
  const logComment = async (key, summary, text, saidAt, round) => {
    const comment = await addComment(key, doc(p(txt(text))));
    const marked = markedFeedback(text);
    return logFeedback({
      client: projectKey, text: marked.body, issueKey: key, issueSummary: summary, loggedBy, saidAt,
      sourceKey: `jira-comment:${comment.id}`, round: marked.round || round,
      source: { type: 'jira', title: `${key}: ${summary}`, url: `${base}/browse/${key}?focusedCommentId=${comment.id}` },
    });
  };

  if (s.step < DEMO.length) {
    const spec = DEMO[s.step];
    const key = await mk(spec);
    for (const [n, fb] of spec.feedback.entries()) {
      await logComment(key, spec.summary, fb.text, new Date(now - fb.daysAgo * 86400000).toISOString(), n + 1);
    }
    s.step += 1;
    return s;
  }
  if (s.step === DEMO.length) {
    // The new deliverable: the app briefs it first.
    const key = await mk(DEMO_NEW);
    await briefNewIssue(key);
    s.highlight = key;
    s.step += 1;
    return s;
  }
  if (s.step === DEMO.length + 1) {
    // Then the client's feedback on it clashes with and repeats earlier feedback.
    const result = await logComment(s.highlight, DEMO_NEW.summary, DEMO_NEW.feedback.text, new Date().toISOString(), 1);
    if (result.flags.length) await addComment(s.highlight, flagsComment(await clientName(projectKey), result.flags));
    s.flags = result.flags.length;
    s.step += 1;
    s.done = true;
  }
  return s;
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
