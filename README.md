# Client Memory

**Proofing tools collect client feedback. Client Memory remembers it.**

Every agency, studio and in-house creative team knows this loop. Round 1, the client asks for a bigger logo. Round 3, they say the logo is too big. Two months later a new designer joins the account and uses the white logo the client said never to use. The client asks for captions again, because last time nobody remembered.

The feedback was written down. It was just scattered across dozens of Jira comments and nobody had time to reread them.

Client Memory is an Atlassian Forge app with a Rovo agent. It reads client feedback where the team already logs it, keeps a running memory per client, and puts the right part of it in front of the team at the moment they need it.

Built for **Codegeist 2026: Build with Context. Ship with Confidence.**

## What it does

**Remembers every point the client made.** A comment that starts with `Client:`, `Client feedback:`, `Feedback:` or `Round 2:` (or contains `#client`) is read as client feedback. So is an email or call notes pasted into the panel, and any Confluence brief or brand guide labelled `client-<project key>`. Claude splits each message into separate points and sorts them:
- **Always**: standing preferences ("never use the white logo", "captions on every video")
- **One-off**: requests about one deliverable ("first 3 seconds faster")

**Catches a change of mind.** When new feedback goes against something the client said before, Client Memory comments on the issue with both versions, the dates and a link to the earlier feedback. The account manager confirms with the client and settles it in one click: *client changed their mind*, *earlier one still stands*, or *both apply*. The old point is kept in the history either way.

**Catches requests that were missed.** When the client asks for something they already asked for, the app flags it as a repeat, because it means the team missed it the first time.

**Briefs every new task.** When a deliverable is created, the app comments with the client's standing preferences that apply to it. A print poster gets the brand colour and logo rules, not the caption rule for videos.

**Checklist before sending.** The Client Memory panel on each issue shows those preferences as a checklist to tick before the work goes to the client, plus all feedback on this deliverable grouped by round.

**Checks a draft before the client sees it.** Paste a script, storyboard notes or a brief on the client's page and the app lists what breaks the client's feedback, quoting their exact words.

**One page per client.** Each Jira project gets a Client Memory page: what they always want, grouped by topic, clashes waiting for a decision, the full history, and how often the app caught a change of mind or a repeat request.

**Rovo agent.** Ask the Client Memory agent:
- "What does Northwind always ask for?"
- "What did they say about the logo?"
- "Check this script against the client's feedback"
- "What should I remember for NW-12?"
- "The client just said the music is too loud." (it logs it and points out the repeat)

## Try it in two minutes

1. Install the app and open any Jira project.
2. Open **Client Memory** in the project sidebar and click **Add a sample client history**. It creates three deliverables for a fictional coffee brand, with feedback across several weeks.
3. Open the newest one, *Autumn launch: 30s TikTok video*. The app has already:
   - briefed it with what the client always asks for
   - caught that the client now wants a smaller logo, after asking for a bigger one
   - caught that the client is complaining about loud music again
4. In the panel, click **Client changed their mind**, then try the **Check a draft** tab.

## How it works

```
Jira comments ("Client: ...") ─┐
Pasted emails / call notes ────┼─► Claude (Forge LLMs) splits into points ─► Forge KVS, per client (= Jira project)
Confluence pages client-<key> ─┘        always / one-off, topic
                                                   │
New feedback ─► shortlist earlier points (shared words, same topic) ─► Claude: contradicts / repeats
New task ────► client's standing preferences ─► Claude: which apply to this deliverable
Draft text ──► client's preferences + related requests ─► Claude: breaks / follows
                                                   │
             issue comment · issue panel checklist · client page · Rovo agent
```

- **Runs on Atlassian.** Feedback is stored in Forge KVS on the customer's own site. The AI uses Claude through **Forge LLMs**, hosted by Atlassian. No outside service, no API keys.
- **Small, cheap calls.** Word matching shortlists at most 25 earlier points before the model compares anything. Relevance results are cached.
- **People decide, the app remembers.** A contradiction is never resolved automatically. The app shows both versions, and the account manager chooses.
- **Permissions.** Each client is a Jira project, and every view and Rovo action checks that the user can see that project or issue.
- **Untrusted text.** Client messages are passed to the model as data, the reply is validated against the shortlist, and if the model can't be reached, simple rules take over (sentence splitting, "always/never" detection, opposite-word checks), so nothing breaks.

## Forge modules

| Module | Used for |
| --- | --- |
| `rovo:agent` + 5 `action`s | Client Memory agent |
| `jira:issuePanel` | Checklist, feedback by round, clashes, log feedback |
| `jira:projectPage` | Client page |
| `trigger` | Issue created, comment added or edited, Confluence page created or edited |
| `llm` | Claude via Forge LLMs |

Storage: Forge KVS. UI: UI Kit.

## Install from source

Requirements: Node.js 22.23+ or 24.22+, Forge CLI 16+, an Atlassian site. Rovo is needed for the agent; a Forge demo site (`forge site provision`) includes it.

```bash
git clone https://github.com/Truthgeng/Memoir.git
cd Memoir
npm install
forge register
forge deploy
forge install --demo-site
```

## Tests

```bash
npm test
```

Runs the backend against mocked Jira, Confluence, storage and model: the sample history, briefing new tasks, capturing comments, contradictions and repeats, settling a clash, pasted emails and rounds, draft checks, Confluence briefs, the Rovo actions, permissions, the no-AI fallback, and rebuilding memory from existing comments.

## Limits

- One Jira project is one client.
- The app reads text: feedback written on images or videos has to be typed or pasted as text.
- The "read existing feedback" scan reads up to 150 issues and 150 pages; everything after install is captured live.

## License

MIT
