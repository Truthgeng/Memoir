import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Checkbox, Heading, Inline, Link, Lozenge, ProgressBar, SectionMessage, Spinner,
  Stack, Strong, Text, TextArea, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
const card = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
});

function Where({ issueKey, round, saidAt, url }) {
  const label = [issueKey, round ? `round ${round}` : null, day(saidAt)].filter(Boolean).join(' · ');
  if (!label) return null;
  return url ? <Link href={url} openNewTab>{label}</Link> : <Text size="small" color="color.text.subtlest">{label}</Text>;
}

function Flag({ f, onResolve, busy }) {
  if (f.type === 'contradicts') {
    return (
      <SectionMessage appearance="warning" title="Goes against earlier feedback">
        <Stack space="space.100">
          <Text><Strong>Now:</Strong> {f.pointText}</Text>
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text><Strong>Before:</Strong> {f.earlierText}</Text>
            <Where issueKey={f.earlierIssueKey} round={f.earlierRound} saidAt={f.earlierSaidAt} url={f.earlierUrl} />
          </Inline>
          {f.reason ? <Text size="small">{f.reason}</Text> : null}
          <Inline space="space.075" shouldWrap>
            <Button isDisabled={busy} onClick={() => onResolve(f.idx, 'new')}>Client changed their mind</Button>
            <Button isDisabled={busy} onClick={() => onResolve(f.idx, 'old')}>Earlier one still stands</Button>
            <Button appearance="subtle" isDisabled={busy} onClick={() => onResolve(f.idx, 'keep')}>Both apply</Button>
          </Inline>
        </Stack>
      </SectionMessage>
    );
  }
  return (
    <SectionMessage appearance="information" title="Asked for again">
      <Stack space="space.100">
        <Text>{f.pointText}</Text>
        <Inline space="space.050" alignBlock="center" shouldWrap>
          <Text size="small">First asked:</Text>
          <Where issueKey={f.earlierIssueKey} round={f.earlierRound} saidAt={f.earlierSaidAt} url={f.earlierUrl} />
        </Inline>
        <Text size="small">The client had to ask twice, so it may have been missed last time.</Text>
        <Inline><Button isDisabled={busy} onClick={() => onResolve(f.idx, 'ack')}>Got it</Button></Inline>
      </Stack>
    </SectionMessage>
  );
}

function App() {
  const [view, setView] = useState(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ticks, setTicks] = useState([]);
  const [boxKey, setBoxKey] = useState(0);

  const load = async () => {
    const v = await invoke('panel:view');
    setView(v);
    if (v && !v.error) setTicks(v.ticks || []);
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    const r = await invoke('panel:log', { text: draft });
    setSaving(false);
    setResult(r);
    if (!r.error) { setDraft(''); setBoxKey((k) => k + 1); load(); }
  };

  const resolve = async (idx, choice) => {
    setBusy(true);
    await invoke('panel:resolve', { idx, choice });
    await load();
    setBusy(false);
  };

  const tick = async (id) => {
    const next = ticks.includes(id) ? ticks.filter((t) => t !== id) : [...ticks, id];
    setTicks(next);
    await invoke('panel:ticks', { ids: next });
  };

  if (!view) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Loading" />
        <Text>Remembering what this client said...</Text>
      </Inline>
    );
  }
  if (view.error) return <SectionMessage appearance="error"><Text>{view.error}</Text></SectionMessage>;

  const { clientName, prefs, rounds, openFlags, totalPoints } = view;
  const doneCount = prefs.filter((pt) => ticks.includes(pt.id)).length;

  return (
    <Stack space="space.200">
      {openFlags.map((f) => <Flag key={`${f.idx}`} f={f} onResolve={resolve} busy={busy} />)}

      <Stack space="space.100">
        <Heading size="xsmall">{`What ${clientName} always asks for`}</Heading>
        {prefs.length ? (
          <Stack space="space.075">
            <ProgressBar value={prefs.length ? doneCount / prefs.length : 0} ariaLabel="Checked" />
            <Text size="small" color="color.text.subtlest">{`${doneCount} of ${prefs.length} checked before sending`}</Text>
            {prefs.map((pt) => (
              <Inline key={pt.id} space="space.100" alignBlock="start">
                <Checkbox isChecked={ticks.includes(pt.id)} onChange={() => tick(pt.id)} label={pt.text} />
                <Where issueKey={pt.issueKey} saidAt={pt.saidAt} url={pt.source?.url} />
              </Inline>
            ))}
          </Stack>
        ) : (
          <Text size="small" color="color.text.subtlest">
            {totalPoints ? 'No standing preferences apply to this one.' : 'Nothing remembered yet. Log the client\'s feedback below, or start a comment with "Client:".'}
          </Text>
        )}
      </Stack>

      {rounds.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Feedback on this deliverable</Heading>
          {rounds.map((r) => (
            <Box key={r.round} xcss={card}>
              <Stack space="space.075">
                <Inline space="space.100" alignBlock="center">
                  <Lozenge appearance="new">{`Round ${r.round}`}</Lozenge>
                  <Text size="small" color="color.text.subtlest">{day(r.saidAt)}</Text>
                </Inline>
                {r.points.map((pt) => (
                  <Inline key={pt.id} space="space.075" alignBlock="center" shouldWrap>
                    {pt.status === 'replaced' ? <Text as="strike">{pt.text}</Text> : <Text>{pt.text}</Text>}
                    {pt.kind === 'standing' ? <Lozenge appearance="discovery">Always</Lozenge> : null}
                    {pt.status === 'replaced' ? <Lozenge appearance="moved">Changed</Lozenge> : null}
                  </Inline>
                ))}
              </Stack>
            </Box>
          ))}
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="xsmall">Log client feedback</Heading>
        <TextArea
          placeholder="Paste the client's email, chat message or call notes"
          key={`log-${boxKey}`}
          onChange={(e) => setDraft(e.target.value)}
          minimumRows={3}
          maxLength={6000}
        />
        <Inline space="space.100" alignBlock="center">
          <Button appearance="primary" onClick={save} isDisabled={saving || draft.trim().length < 4}>
            {saving ? 'Reading feedback...' : 'Save feedback'}
          </Button>
          <Button appearance="subtle" iconBefore="refresh" onClick={load}>Refresh</Button>
        </Inline>
        {result?.error ? <SectionMessage appearance="error"><Text>{result.error}</Text></SectionMessage> : null}
        {result && !result.error ? (
          <SectionMessage appearance={result.flags.length ? 'warning' : 'success'}>
            <Text>
              {`Saved ${result.added.length} point${result.added.length === 1 ? '' : 's'}.`}
              {result.flags.length ? ` ${result.flags.length} clash or repeat with earlier feedback, see above.` : ' Nothing clashes with earlier feedback.'}
              {result.ai === false ? ' (AI was unavailable, so this used simple rules.)' : ''}
            </Text>
          </SectionMessage>
        ) : null}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
