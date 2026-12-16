import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, ProgressBar,
  SectionMessage, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Text, TextArea, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
const pageBox = xcss({ padding: 'space.300', maxWidth: '1100px' });
const pad = xcss({ paddingTop: 'space.200' });
const stat = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  backgroundColor: 'color.background.neutral',
  minWidth: '150px',
});
const card = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
});

function Stat({ n, label }) {
  return (
    <Box xcss={stat}>
      <Stack space="space.025">
        <Heading size="large">{String(n)}</Heading>
        <Text size="small">{label}</Text>
      </Stack>
    </Box>
  );
}

function Source({ pt }) {
  const label = [pt.issueKey, pt.round ? `round ${pt.round}` : null, day(pt.saidAt)].filter(Boolean).join(' · ') || pt.source?.title || '';
  return pt.source?.url ? <Link href={pt.source.url} openNewTab>{label}</Link> : <Text size="small">{label}</Text>;
}

function DraftCheck({ clientName }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setRes(await invoke('profile:check', { text }));
    setBusy(false);
  };
  return (
    <Stack space="space.150">
      <Text>{`Paste a script, storyboard notes, a plan or a brief. Memoir checks it against everything ${clientName} has asked for, before the client sees it.`}</Text>
      <TextArea onChange={(e) => setText(e.target.value)} minimumRows={5} placeholder="e.g. 30s vertical video. Opens on a 5 second slow pan, stock coffee shots, white logo on the end card, upbeat track..." />
      <Inline><Button appearance="primary" onClick={run} isDisabled={busy || text.trim().length < 8}>{busy ? 'Checking...' : 'Check draft'}</Button></Inline>
      {res?.error ? <SectionMessage appearance="error"><Text>{res.error}</Text></SectionMessage> : null}
      {res && !res.error ? (
        <Stack space="space.100">
          {res.breaks.length ? (
            <SectionMessage appearance="warning" title={`${res.breaks.length} thing${res.breaks.length > 1 ? 's' : ''} the client won't like`}><Text>{`Fix these before sending.${res.missing?.length ? ` ${res.missing.length} more of their rules aren't mentioned yet.` : ''}`}</Text></SectionMessage>
          ) : (
            <SectionMessage appearance="success" title="Nothing goes against the client's feedback"><Text>{`Checked against ${res.checked} things they asked for.`}</Text></SectionMessage>
          )}
          {res.breaks.map((pt) => (
            <Box key={pt.id} xcss={card}>
              <Stack space="space.075">
                <Inline space="space.100" alignBlock="center"><Lozenge appearance="removed" isBold>Breaks</Lozenge><Source pt={pt} /></Inline>
                <Text><Strong>{pt.text}</Strong></Text>
                {pt.why ? <Text size="small">{pt.why}</Text> : null}
              </Stack>
            </Box>
          ))}
          {res.missing?.map((pt) => (
            <Box key={pt.id} xcss={card}>
              <Stack space="space.075">
                <Inline space="space.100" alignBlock="center"><Lozenge appearance="inprogress">Not mentioned</Lozenge><Source pt={pt} /></Inline>
                <Text>{pt.text}</Text>
                {pt.why ? <Text size="small">{pt.why}</Text> : null}
              </Stack>
            </Box>
          ))}
          {res.follows.map((pt) => (
            <Box key={pt.id} xcss={card}>
              <Stack space="space.075">
                <Inline space="space.100" alignBlock="center"><Lozenge appearance="success">Follows</Lozenge><Source pt={pt} /></Inline>
                <Text>{pt.text}</Text>
              </Stack>
            </Box>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [job, setJob] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = async () => setData(await invoke('profile:get'));
  useEffect(() => { load(); }, []);

  const scan = async () => {
    let state = {};
    setJob({ kind: 'scan', running: true, state });
    for (let i = 0; i < 40; i += 1) {
      state = await invoke('profile:scan', { state });
      setJob({ kind: 'scan', running: state.phase !== 'done', state });
      if (state.phase === 'done' || state.error) break;
    }
    await load();
  };

  const seed = async () => {
    let state = {};
    setJob({ kind: 'seed', running: true });
    for (let i = 0; i < 8; i += 1) {
      state = await invoke('profile:seed', { state });
      if (state.error || state.done) break;
    }
    setJob({ kind: 'seed', running: false, result: state });
    await load();
  };

  const act = async (name, payload) => {
    setBusyId(payload.id || `${payload.issueKey}:${payload.idx}`);
    await invoke(name, payload);
    await load();
    setBusyId(null);
  };

  if (!data) return <Box xcss={pageBox}><Inline space="space.100"><Spinner size="small" label="Loading" /><Text>Loading what this client said...</Text></Inline></Box>;
  if (data.error) return <Box xcss={pageBox}><SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage></Box>;

  const { clientName, standing, byTopic, recent, replaced, openFlags, stats } = data;

  const jobMessage = job ? (
    <Stack space="space.075">
      {job.running ? <ProgressBar isIndeterminate ariaLabel="Working" /> : null}
      {job.kind === 'scan' && job.state ? (
        <Text size="small">{`${job.running ? 'Reading' : 'Done'}: ${job.state.issues || 0} issues and ${job.state.pages || 0} pages read, ${job.state.points || 0} feedback points found.${job.state.jiraError ? ` Jira: ${job.state.jiraError}.` : ''}${job.state.confluenceError ? ` Confluence: ${job.state.confluenceError}.` : ''}`}</Text>
      ) : null}
      {job.kind === 'seed' && job.running ? <Text size="small">Creating a sample client history (about 30 seconds)...</Text> : null}
      {job.kind === 'seed' && job.result?.error ? <SectionMessage appearance="error"><Text>{job.result.error}</Text></SectionMessage> : null}
      {job.kind === 'seed' && job.result?.highlight ? (
        <SectionMessage appearance="success" title="Sample client history added">
          <Text>{`Created ${job.result.created.join(', ')}. Open ${job.result.highlight} to see feedback that goes against what the client said before.`}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  ) : null;

  const setupButtons = (
    <Inline space="space.100" shouldWrap>
      <Button iconBefore="refresh" onClick={scan} isDisabled={job?.running}>Read existing feedback</Button>
      <Button iconBefore="add" onClick={seed} isDisabled={job?.running}>Add a sample client history</Button>
    </Inline>
  );

  if (!stats.points) {
    return (
      <Box xcss={pageBox}>
        <Stack space="space.200">
          <EmptyState
            header={`Memoir has nothing on ${clientName} yet`}
            description='Start any comment with "Client:" or "Round 2:" and paste what the client said. Or read the feedback already in this project.'
            primaryAction={<Button appearance="primary" onClick={scan} isDisabled={job?.running}>Read existing feedback</Button>}
            secondaryAction={<Button onClick={seed} isDisabled={job?.running}>Add a sample client history</Button>}
          />
          {jobMessage}
        </Stack>
      </Box>
    );
  }

  const historyRows = recent.map((pt) => ({
    key: pt.id,
    cells: [
      { key: pt.text, content: pt.status === 'replaced' ? <Text as="strike">{pt.text}</Text> : <Text>{pt.text}</Text> },
      { key: pt.topic, content: <Lozenge>{pt.topic}</Lozenge> },
      { key: pt.saidAt || '', content: <Source pt={pt} /> },
      {
        key: `a-${pt.id}`,
        content: (
          <Inline space="space.050">
            <Button spacing="compact" isDisabled={busyId === pt.id} onClick={() => act('profile:setKind', { id: pt.id, kind: 'standing' })}>Always applies</Button>
            <Button spacing="compact" appearance="subtle" iconBefore="trash" isDisabled={busyId === pt.id} onClick={() => act('profile:delete', { id: pt.id })} />
          </Inline>
        ),
      },
    ],
  }));

  return (
    <Box xcss={pageBox}>
      <Stack space="space.300">
        <Stack space="space.100">
          <Heading size="large">{`Memoir: ${clientName}`}</Heading>
          <Text>Everything this client has told the team, in one place. New tasks start with what they always ask for, and new feedback is checked against what they said before.</Text>
        </Stack>

        <Inline space="space.150" shouldWrap>
          <Stat n={stats.standing} label="things they always want" />
          <Stat n={stats.points} label="feedback points remembered" />
          <Stat n={stats.deliverables} label="deliverables" />
          <Stat n={stats.contradictionsEver} label="changes of mind caught" />
          <Stat n={stats.repeatsEver} label="repeat requests caught" />
        </Inline>

        <Tabs id="cm-tabs">
          <TabList>
            <Tab>{`Always (${standing.length})`}</Tab>
            <Tab>{`Needs a decision (${openFlags.length})`}</Tab>
            <Tab>History</Tab>
            <Tab>Check a draft</Tab>
            <Tab>Setup</Tab>
          </TabList>

          <TabPanel>
            <Box xcss={pad}>
              <Stack space="space.200">
                {standing.length ? Object.entries(byTopic).map(([topic, pts]) => (
                  <Stack key={topic} space="space.075">
                    <Heading size="xsmall">{topic.charAt(0).toUpperCase() + topic.slice(1)}</Heading>
                    {pts.map((pt) => (
                      <Box key={pt.id} xcss={card}>
                        <Inline spread="space-between" alignBlock="center" shouldWrap>
                          <Stack space="space.050">
                            <Text><Strong>{pt.text}</Strong></Text>
                            <Source pt={pt} />
                          </Stack>
                          <Inline space="space.050">
                            <Button spacing="compact" isDisabled={busyId === pt.id} onClick={() => act('profile:setKind', { id: pt.id, kind: 'request' })}>One-off only</Button>
                            <Button spacing="compact" appearance="subtle" iconBefore="trash" isDisabled={busyId === pt.id} onClick={() => act('profile:delete', { id: pt.id })} />
                          </Inline>
                        </Inline>
                      </Box>
                    ))}
                  </Stack>
                )) : <Text>No standing preferences yet. When the client says "always" or "never", it lands here.</Text>}
              </Stack>
            </Box>
          </TabPanel>

          <TabPanel>
            <Box xcss={pad}>
              <Stack space="space.150">
                {openFlags.length ? openFlags.map((f) => (
                  <SectionMessage key={`${f.issueKey}:${f.idx}`} appearance={f.type === 'contradicts' ? 'warning' : 'information'} title={f.type === 'contradicts' ? `${f.issueKey}: goes against earlier feedback` : `${f.issueKey}: asked for again`}>
                    <Stack space="space.075">
                      <Text><Strong>Now:</Strong> {f.pointText}</Text>
                      <Text><Strong>{f.type === 'contradicts' ? 'Before:' : 'First asked:'}</Strong> {`${f.earlierText} (${[f.earlierIssueKey, day(f.earlierSaidAt)].filter(Boolean).join(', ')})`}</Text>
                      {f.reason ? <Text size="small">{f.reason}</Text> : null}
                      <Inline space="space.075" shouldWrap>
                        {f.type === 'contradicts' ? (
                          <>
                            <Button isDisabled={busyId === `${f.issueKey}:${f.idx}`} onClick={() => act('profile:resolve', { issueKey: f.issueKey, idx: f.idx, choice: 'new' })}>Client changed their mind</Button>
                            <Button isDisabled={busyId === `${f.issueKey}:${f.idx}`} onClick={() => act('profile:resolve', { issueKey: f.issueKey, idx: f.idx, choice: 'old' })}>Earlier one still stands</Button>
                            <Button appearance="subtle" isDisabled={busyId === `${f.issueKey}:${f.idx}`} onClick={() => act('profile:resolve', { issueKey: f.issueKey, idx: f.idx, choice: 'keep' })}>Both apply</Button>
                          </>
                        ) : (
                          <Button isDisabled={busyId === `${f.issueKey}:${f.idx}`} onClick={() => act('profile:resolve', { issueKey: f.issueKey, idx: f.idx, choice: 'ack' })}>Got it</Button>
                        )}
                      </Inline>
                    </Stack>
                  </SectionMessage>
                )) : <Text>Nothing waiting. Clashes and repeat requests show up here when new feedback comes in.</Text>}
              </Stack>
            </Box>
          </TabPanel>

          <TabPanel>
            <Box xcss={pad}>
              <Stack space="space.200">
                <DynamicTable
                  head={{ cells: [
                    { key: 'text', content: 'One-off requests', width: 50 },
                    { key: 'topic', content: 'Topic', width: 10 },
                    { key: 'when', content: 'Where and when', width: 22 },
                    { key: 'a', content: '', width: 18 },
                  ] }}
                  rows={historyRows}
                  rowsPerPage={12}
                  emptyView={<Text>No one-off requests yet.</Text>}
                />
                {replaced.length ? (
                  <Stack space="space.075">
                    <Heading size="xsmall">Changed their mind</Heading>
                    {replaced.map((pt) => (
                      <Box key={pt.id} xcss={card}>
                        <Inline spread="space-between" alignBlock="center" shouldWrap>
                          <Stack space="space.050">
                            <Text as="strike">{pt.text}</Text>
                            <Text size="small">{`Now: ${pt.replacedText || 'newer feedback'}`}</Text>
                            <Source pt={pt} />
                          </Stack>
                          <Button spacing="compact" isDisabled={busyId === pt.id} onClick={() => act('profile:restore', { id: pt.id })}>Restore</Button>
                        </Inline>
                      </Box>
                    ))}
                  </Stack>
                ) : null}
              </Stack>
            </Box>
          </TabPanel>

          <TabPanel>
            <Box xcss={pad}><DraftCheck clientName={clientName} /></Box>
          </TabPanel>

          <TabPanel>
            <Box xcss={pad}>
              <Stack space="space.150">
                <Text><Strong>In Jira:</Strong> start a comment with "Client:", "Client feedback:", "Feedback:" or "Round 2:" and paste what the client said, or add #client anywhere in the comment. You can also paste an email into the Memoir panel on any issue.</Text>
                <Text><Strong>In Confluence:</Strong> add the label <Strong>{`client-${data.client.toLowerCase()}`}</Strong> to a brief or brand guide page. It is read as feedback from this client.</Text>
                <Text><Strong>Each Jira project is one client.</Strong> Memoir sorts each point into things they always want and one-off requests, and checks every new point against what they said before.</Text>
                {setupButtons}
                {jobMessage}
              </Stack>
            </Box>
          </TabPanel>
        </Tabs>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
