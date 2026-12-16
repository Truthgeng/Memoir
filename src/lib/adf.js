// Helpers for Atlassian Document Format (ADF), the JSON format Jira and
// Confluence use for rich text.

const BLOCK_TYPES = new Set([
  'paragraph', 'heading', 'listItem', 'decisionItem', 'taskItem',
  'blockquote', 'codeBlock', 'tableCell', 'tableHeader', 'panel', 'rule',
]);

/** Plain text of an ADF node (or a plain string), with line breaks between blocks. */
export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return node.attrs?.text || '';
  if (node.type === 'emoji') return node.attrs?.text || '';
  if (node.type === 'inlineCard') return node.attrs?.url || '';
  if (node.type === 'status') return node.attrs?.text || '';
  if (node.type === 'date') {
    const ts = Number(node.attrs?.timestamp);
    return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '';
  }
  const inner = adfToText(node.content || []);
  return BLOCK_TYPES.has(node.type) ? `${inner}\n` : inner;
}

/** Collapse whitespace so text compares and displays cleanly. */
export function clean(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

// A comment counts as client feedback when its first line starts with a marker
// such as "Client:", "Client feedback:", "Feedback:" or "Round 2:", or when it
// contains #client or #feedback anywhere.
const MARKER = /^\s*(?:client\s+feedback|client\s+says|client|feedback|round\s*\d+(?:\s+feedback)?)\s*[:\-–]\s*/i;
const TAG = /#(?:client|feedback)\b/gi;

/**
 * If the text is marked as client feedback, return it without the marker
 * (all lines, since a pasted email spans several). Otherwise return null.
 */
export function markedFeedback(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const lines = raw.split(/\n/);
  const firstIdx = lines.findIndex((l) => l.trim());
  const first = lines[firstIdx] || '';
  const round = first.match(/^\s*round\s*(\d+)/i);
  if (MARKER.test(first)) {
    lines[firstIdx] = first.replace(MARKER, '');
    const body = lines.join('\n').replace(TAG, '').trim();
    return body.length >= 4 ? { body, round: round ? Number(round[1]) : null } : null;
  }
  if (TAG.test(raw)) {
    TAG.lastIndex = 0;
    const body = raw.replace(TAG, '').trim();
    return body.length >= 4 ? { body, round: null } : null;
  }
  return null;
}

/** Split free text into short points: bullet lines, numbered lines or sentences. */
export function splitPoints(text) {
  const lines = String(text || '')
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
  const out = [];
  for (const line of lines) {
    const parts = line.split(/(?<=[.!?])\s+(?=[A-Z])/);
    for (const part of parts) {
      const t = clean(part);
      if (t.length >= 6 && !/^(hi|hello|hey|thanks|thank you|regards|best|cheers)\b/i.test(t)) out.push(t);
    }
  }
  return out;
}

/** Build a small ADF document from simple parts, for comments the app posts. */
export const doc = (...content) => ({ type: 'doc', version: 1, content });
export const p = (...content) => ({ type: 'paragraph', content });
export const txt = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
export const strong = (text) => txt(text, [{ type: 'strong' }]);
export const em = (text) => txt(text, [{ type: 'em' }]);
export const link = (text, href) => txt(text, [{ type: 'link', attrs: { href } }]);
export const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((parts) => ({ type: 'listItem', content: [p(...parts)] })),
});
export const panel = (panelType, ...content) => ({ type: 'panel', attrs: { panelType }, content });
