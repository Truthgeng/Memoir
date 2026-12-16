export const db = { issues: {}, comments: {}, pages: {}, labels: {}, posted: [], userDenied: new Set(), projects: { NW: { key: 'NW', name: 'Northwind Coffee', issueTypes: [{ id: '10001', name: 'Task', subtask: false }] } }, seq: 100, cseq: 1000 };
export const route = (strings, ...vals) => strings.reduce((a, s, i) => a + s + (i < vals.length ? encodeURIComponent(vals[i]) : ''), '');
const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
function jira(path, opts = {}, asUser) {
  const u = new URL('https://x' + path);
  let m;
  if (u.pathname === '/rest/api/3/serverInfo') return res(200, { baseUrl: 'https://demo.atlassian.net' });
  if (u.pathname === '/rest/api/3/myself') return res(200, { displayName: 'Ama (AM)' });
  if ((m = u.pathname.match(/^\/rest\/api\/3\/project\/([^/]+)$/))) {
    const p = db.projects[decodeURIComponent(m[1])];
    if (!p || (asUser && db.userDenied.has('project:' + p.key))) return res(404, {});
    return res(200, p);
  }
  if (u.pathname === '/rest/api/3/issue' && opts.method === 'POST') {
    const f = JSON.parse(opts.body).fields;
    const key = `${f.project.key}-${++db.seq}`;
    db.issues[key] = { id: String(db.seq), key, fields: { summary: f.summary, description: f.description, project: { key: f.project.key }, created: new Date().toISOString() } };
    return res(201, { key, id: String(db.seq) });
  }
  if ((m = u.pathname.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment\/([^/]+)$/))) return res(200, db.comments[m[1]].find((c) => c.id === m[2]));
  if ((m = u.pathname.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/))) {
    if (opts.method === 'POST') {
      const c = { id: String(++db.cseq), body: JSON.parse(opts.body).body, author: { displayName: 'Client Memory' }, created: new Date().toISOString() };
      (db.comments[m[1]] = db.comments[m[1]] || []).push(c);
      db.posted.push({ key: m[1], body: c.body });
      return res(201, c);
    }
    return res(200, { comments: db.comments[m[1]] || [] });
  }
  if ((m = u.pathname.match(/^\/rest\/api\/3\/issue\/([^/]+)$/))) {
    const key = decodeURIComponent(m[1]);
    if (!db.issues[key] || (asUser && db.userDenied.has(key))) return res(404, {});
    return res(200, db.issues[key]);
  }
  if (u.pathname === '/rest/api/3/search/jql') {
    const proj = (u.searchParams.get('jql').match(/project = "([^"]+)"/) || [])[1];
    return res(200, { issues: Object.values(db.issues).filter((i) => !proj || i.fields.project.key === proj), isLast: true });
  }
  return res(404, { path });
}
function confluence(path) {
  const u = new URL('https://x' + path);
  let m;
  if (u.pathname === '/wiki/api/v2/pages') return res(200, { results: Object.values(db.pages), _links: { base: 'https://demo.atlassian.net/wiki' } });
  if ((m = u.pathname.match(/^\/wiki\/api\/v2\/pages\/([^/]+)\/labels$/))) return res(200, { results: (db.labels[m[1]] || []).map((name) => ({ name })) });
  if ((m = u.pathname.match(/^\/wiki\/api\/v2\/pages\/([^/]+)$/))) return res(200, db.pages[m[1]]);
  return res(404, {});
}
const client = (asUser) => ({ requestJira: async (p, o) => jira(p, o, asUser), requestConfluence: async (p, o) => confluence(p, o, asUser) });
export default { asApp: () => client(false), asUser: () => client(true) };
