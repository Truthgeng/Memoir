// Thin wrappers around the Jira and Confluence REST APIs.
import api, { route } from '@forge/api';

const who = (asUser) => (asUser ? api.asUser() : api.asApp());

async function json(res, what) {
  if (res.ok) return res.status === 204 ? null : res.json();
  const body = await res.text().catch(() => '');
  const err = new Error(`${what} failed (${res.status})`);
  err.status = res.status;
  err.body = body.slice(0, 300);
  throw err;
}

let siteBase;
/** https://yoursite.atlassian.net */
export async function siteUrl() {
  if (siteBase) return siteBase;
  try {
    const info = await json(await api.asApp().requestJira(route`/rest/api/3/serverInfo`), 'serverInfo');
    siteBase = (info.baseUrl || '').replace(/\/$/, '');
  } catch {
    siteBase = '';
  }
  return siteBase;
}

// ---------- Jira ----------

const ISSUE_FIELDS = 'summary,description,project,status,issuetype,created,reporter';

export async function getIssue(key, { asUser = false } = {}) {
  const res = await who(asUser).requestJira(route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`);
  return json(res, `Read issue ${key}`);
}

/** True when the current user can see the issue. */
export async function userCanSeeIssue(key) {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
    return res.ok;
  } catch {
    return false;
  }
}

export async function getComment(issueKey, commentId) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`);
  return json(res, 'Read comment');
}

export async function getComments(issueKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=100&orderBy=created`);
  const data = await json(res, 'Read comments');
  return data.comments || [];
}

export async function addComment(issueKey, body) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
  return json(res, 'Add comment');
}

/** JQL search (enhanced search endpoint). */
export async function searchIssues(jql, { fields = 'summary', maxResults = 50, nextPageToken } = {}) {
  const res = nextPageToken
    ? await api.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=${maxResults}&nextPageToken=${nextPageToken}`)
    : await api.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=${maxResults}`);
  return json(res, 'Search issues');
}

// ---------- Confluence ----------

export async function getPage(id, { asUser = false } = {}) {
  const res = await who(asUser).requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`);
  return json(res, `Read page ${id}`);
}

export async function userCanSeePage(id) {
  try {
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}`);
    return res.ok;
  } catch {
    return false;
  }
}

/** Recently changed pages, with their bodies. */
export async function listRecentPages({ limit = 25, cursor } = {}) {
  const res = cursor
    ? await api.asApp().requestConfluence(route`/wiki/api/v2/pages?limit=${limit}&sort=-modified-date&body-format=atlas_doc_format&cursor=${cursor}`)
    : await api.asApp().requestConfluence(route`/wiki/api/v2/pages?limit=${limit}&sort=-modified-date&body-format=atlas_doc_format`);
  const data = await json(res, 'List pages');
  const next = data?._links?.next ? new URLSearchParams(data._links.next.split('?')[1] || '').get('cursor') : null;
  return { pages: data.results || [], cursor: next, base: data?._links?.base };
}

export function pageAdf(page) {
  const raw = page?.body?.atlas_doc_format?.value;
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

export async function pageUrl(page, base) {
  const webui = page?._links?.webui;
  if (!webui) return '';
  const root = (base || page?._links?.base || `${await siteUrl()}/wiki`).replace(/\/$/, '');
  return `${root}${webui}`;
}

export async function getProject(key, { asUser = false } = {}) {
  const res = await who(asUser).requestJira(route`/rest/api/3/project/${key}`);
  return json(res, `Read project ${key}`);
}

export async function createIssue(fields) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return json(res, 'Create issue');
}


export async function getPageLabels(id) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${id}/labels?limit=50`);
  const data = await json(res, 'Read page labels');
  return (data.results || []).map((l) => String(l.name || '').toLowerCase());
}
