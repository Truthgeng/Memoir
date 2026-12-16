// Rule-based stand-in for Claude, so tests are repeatable.
export const calls = [];
export async function list() { return { models: [{ model: 'claude-haiku-4-5-20251001', status: 'active', class: 'haiku' }] }; }
const reply = (obj) => ({ choices: [{ message: { role: 'assistant', content: 'Sure:\n' + JSON.stringify(obj) } }] });
const topicOf = (t) => (/logo/i.test(t) ? 'logo' : /music|voiceover/i.test(t) ? 'music' : /caption/i.test(t) ? 'video' : /stock|photo/i.test(t) ? 'imagery' : /green|colou?r/i.test(t) ? 'colour' : /tone|corporate/i.test(t) ? 'tone' : 'other');
export async function chat(req) {
  calls.push(req);
  if (globalThis.__llmDown) throw new Error('LLM down');
  const sys = req.messages[0].content;
  const user = req.messages[1].content;
  if (sys.includes('list each separate thing')) {
    const body = user.split('FEEDBACK:')[1].replace(/"""/g, '');
    const pts = body.split(/\n|(?<=[.!?])\s+/).map((s) => s.replace(/^\s*[-*]\s*/, '').trim()).filter((s) => s.length > 5 && !/^(love|much better|looks great|thanks|hi)/i.test(s) && !/^a few things/i.test(s));
    return reply({ points: pts.map((t) => ({ text: t, kind: /always|never|from now on|every video/i.test(t) ? 'standing' : 'request', topic: topicOf(t) })) });
  }
  if (sys.includes('Compare each NEW point')) {
    const [a, b] = user.split('EARLIER:');
    const news = a.replace('NEW:', '').trim().split('\n').map((l) => l.replace(/^\d+\.\s*/, ''));
    const olds = b.trim().split('\n').map((l) => l.replace(/^\d+\.\s*/, ''));
    const pairs = [];
    news.forEach((n, i) => olds.forEach((o, j) => {
      if (/logo/i.test(n) && /logo/i.test(o) && /smaller|too big/i.test(n) && /bigger/i.test(o)) pairs.push({ new: i + 1, earlier: j + 1, relation: 'contradicts', reason: 'Earlier they wanted a bigger logo.' });
      if (/music.*loud/i.test(n) && /music.*loud/i.test(o)) pairs.push({ new: i + 1, earlier: j + 1, relation: 'repeats', reason: 'Same complaint as before.' });
    }));
    return reply({ pairs });
  }
  if (sys.includes('Pick which of the client')) {
    const prefs = user.split('PREFERENCES:')[1].trim().split('\n');
    const work = user.split('PREFERENCES:')[0];
    return reply({ picks: prefs.map((_, j) => ({ n: j + 1, reason: 'applies' })).filter((_, j) => !(/poster|print/i.test(work) && /caption/i.test(prefs[j]))) });
  }
  if (sys.includes('Check it against what the CLIENT ASKED FOR')) {
    const [d, c] = user.split('CLIENT ASKED FOR:');
    const pts = c.trim().split('\n');
    const results = [];
    pts.forEach((p, j) => {
      if (/dark logo/i.test(p) && /white logo/i.test(d)) results.push({ n: j + 1, verdict: 'breaks', reason: 'Draft uses the white logo.' });
      if (/stock/i.test(p) && /stock/i.test(d)) results.push({ n: j + 1, verdict: 'breaks', reason: 'Draft uses stock shots.' });
      if (/caption/i.test(p) && /caption/i.test(d)) results.push({ n: j + 1, verdict: 'follows', reason: 'Has captions.' });
    });
    return reply({ results });
  }
  return reply({});
}
