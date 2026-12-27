<img src="assets/brand/prwalk-icon.svg" alt="" width="72">

# prwalk

Turns a pull request on GitHub, GitLab or Bitbucket into one HTML page that explains the change flow by flow, so a reviewer can understand a large pull request without reading every file.

The page opens with a map of the whole application: its main parts, how they connect, which ones this change touches, and the route each changed flow takes through them. Then, for each flow whose behaviour changed, it draws a map of its steps, with the new route solid and the old one dotted. It then shows how the flow behaved before and after, the cases the new code handles, the callers that were found, and the parts that could not be traced. Every statement quotes the code it rests on. Every changed region is accounted for: in a flow, in "no behavioural effect", or in "not placed".

It explains. It gives no approval verdict and posts nothing by itself. You can [write comments and approve](#read-and-write-comments) from the app.

## What you need

- Node 22.12 or later
- `git`
- A sign-in for the site your pull requests are on:
  - **GitHub:** [GitHub CLI](https://cli.github.com), signed in (`gh auth status`)
  - **GitLab:** [GitLab CLI](https://gitlab.com/gitlab-org/cli), signed in (`glab auth status`)
  - **Bitbucket:** a token, see [Sign in to Bitbucket](#sign-in-to-bitbucket)
- A coding agent, installed and signed in. The tool uses it to read the code and write the descriptions: [Claude Code](https://claude.com/claude-code) unless you [choose Codex or Cursor](#choose-the-agent-that-reads-the-code)
- `python3`, only for Python repositories

## Install

Add the skill to your coding agent:

```bash
npx skills add SanjuSudheerM/prwalk --skill prwalk --global --agent claude-code codex cursor
```

Then ask it, with the address of your pull request:

```text
walk me through https://github.com/OWNER/REPO/pull/123
```

The agent runs `prwalk`, opens the app, and sums up the flows and what the tool could not explain. It gives no verdict and posts nothing.

The skill needs the `prwalk` command. If you do not have it, the agent asks you first, then installs it. You can also [install it yourself](#install-the-command-yourself).

Name only the agents you use. Leave out `--global` to add it to the current project instead. This uses the open [skills](https://github.com/vercel-labs/skills) installer, which reports installs to its makers unless you add `--no-telemetry`.

| Agent | Where the skill goes | Call it by name |
|---|---|---|
| Claude Code | `~/.claude/skills/prwalk`, a link to the folder below | `/prwalk` |
| Codex | `~/.agents/skills/prwalk` | `$prwalk` |
| Cursor | `~/.agents/skills/prwalk` | `/prwalk` |

To update the skill (the command is [updated separately](#install-the-command-yourself)):

```bash
npx skills update prwalk --global
```

Codex and Cursor may run commands in a sandbox. `prwalk` needs the network, your `gh` and coding agent sign-ins, and to write to `~/.cache/prwalk`, so approve it when the agent asks to run it outside the sandbox.

Started from Codex, the skill has Codex read the code. Started from Cursor, it uses Claude Code if you have it, and Cursor if not.

Pages are kept in `~/.cache/prwalk/pages`.

## Install the command yourself

You need this to run `prwalk` from a terminal without the skill, or if you do not want your agent to install it.

Get the code from GitHub.

```bash
git clone https://github.com/SanjuSudheerM/prwalk.git ~/.local/share/prwalk
```

Install what it needs and build the app:

```bash
npm --prefix ~/.local/share/prwalk install
```

Put the `prwalk` command on your path:

```bash
npm install -g ~/.local/share/prwalk
```

Keep the folder: the command runs from it. `npm install -g` straight from the GitHub address does not work, because npm leaves the command pointing at a temporary folder.

To update, pull and build again:

```bash
git -C ~/.local/share/prwalk pull && npm --prefix ~/.local/share/prwalk install
```

## Use it from a terminal

A pull request:

```bash
prwalk https://github.com/OWNER/REPO/pull/123
```

The page is written to the current folder. Open it in a browser. It has no scripts and loads nothing from the network.

A GitLab merge request or a Bitbucket pull request works the same way, with the address from your browser:

```bash
prwalk https://gitlab.com/GROUP/PROJECT/-/merge_requests/123
```

```bash
prwalk https://bitbucket.org/WORKSPACE/REPO/pull-requests/123
```

Two commits in a repository on your machine, with no site involved:

```bash
prwalk --local path/to/repo --base main --head my-branch
```

Compare the code with design documents, and list what the code does that they do not mention:

```bash
prwalk https://github.com/OWNER/REPO/pull/123 --doc hld.md --doc lld.md --with-description
```

### Sign in to Bitbucket

Bitbucket has no command-line program of its own to hold a sign-in, so `prwalk` reads a token from `BITBUCKET_TOKEN`. Create an [API token](https://support.atlassian.com/bitbucket-cloud/docs/create-an-api-token/) with the scopes `read:repository:bitbucket` and `read:pullrequest:bitbucket`; Bitbucket's API description counts writing comments under the second. To approve from the app, add `write:pullrequest:bitbucket`. A repository access token works too. Set it in the terminal you run `prwalk` from.

You can build a walkthrough of a public repository without a token. You need one for a private repository, to post comments, and to approve.

### Choose the agent that reads the code

```bash
prwalk https://github.com/OWNER/REPO/pull/123 --agent codex
```

| `--agent` | Program it runs | State |
|---|---|---|
| `claude` (default) | `claude` | The most locked down |
| `codex` | `codex` | Works. Uses the model named in your Codex settings and ignores the rest of them. If Codex says the model is not supported, update Codex. |
| `cursor` | `cursor-agent` | Experimental: not yet run against Cursor itself. Refused unless you add `--allow-unrestricted-reads`, because it may read your other files. |

They are not equally locked down. Read [Safety](#safety) before you use Codex or Cursor on code from someone you do not trust.

### Check for newer commits

Later, find out whether the pull request has moved on since the page was built. This makes no AI call:

```bash
prwalk --check pr-123.walkthrough.html
```

## Try the example

[`example/checkout-payments.json`](example/checkout-payments.json) is a finished walkthrough of a small, made-up pull request, in the format `--json` writes. It needs no sign-in and makes no AI call. Once the `prwalk` command is installed, start the app:

```bash
npm --prefix ~/.local/share/prwalk/ui run preview
```

Open the address it prints and choose the file. `--serve` does not take it, because there is no real pull request behind it.

In the file, `regions` holds every changed piece of code, `app` the application map, and `flows` the explanation of each flow.

This is what it looks like in the app.

**The application map:** the parts this change touches, and the route each flow takes through them.

![Application map with two numbered flows running through four columns of parts. The Payments part is selected and its files and code are listed beside it.](example/screenshots/application-map.webp)

**A flow's map:** its new, changed and unchanged steps, with the old route dotted.

![Map of the checkout flow. A new step checks the total, then the route splits into charging the card or refusing the order.](example/screenshots/flow-map.webp)

**Before and after:** what the flow did and does now, above the code each statement quotes.

![Before and After statements side by side, above the diff of src/pay.ts.](example/screenshots/before-and-after.webp)

**Every change:** each changed region and where it was placed, including those the tool could not explain.

![Table of all eight changes. A change marked "Needs reading" is selected and its diff is shown beside it.](example/screenshots/changes.webp)

## Work through it in the app

The page is for reading. The app in `ui/` shows the same walkthrough as something to work through: select a part or a step on a map and its code opens beside it, search every change, and mark what you have read.

`npm install` builds the app. Ask for it along with the page:

```bash
prwalk https://github.com/OWNER/REPO/pull/123 --app pr-123.app.html
```

That is one file with the app and the walkthrough inside. Open it in a browser; there is no server to run, and it cannot load anything from the network.

### Read and write comments

Save the data with `--json`, then serve it:

```bash
prwalk --serve pr-123.walkthrough.json
```

Open the address it prints. Review comments already on the pull request appear under the lines they are about. To write one, point at a line, select "+", and choose "Post to GitHub" (or GitLab, or Bitbucket). It is posted at once, from the account `gh` or `glab` is signed in to, or the one your Bitbucket token belongs to. Reload the page to see newer comments.

- A comment whose line is not certain, such as one written on an older commit, is listed under its file instead.
- Comments in the pull request's general conversation are not shown. Replies and comments on several lines have to be written on the site.
- Once a pull request has newer commits, Bitbucket takes no comments on the older ones, so build the walkthrough again first. GitLab and GitHub still take them.
- GitLab comments you have saved as drafts are not shown.
- The server answers only on your machine, at an address that is new each time. Do not share the address: anyone on your machine who has it can comment and approve as you. `Ctrl+C` stops it.
- A page saved with `--app` stays offline and has no comments.

To approve the pull request, select "Approve" at the top of the page and confirm. It is approved at once, from the same account. `prwalk` never approves by itself.

- Changes you have not marked as read are counted in the confirmation, but do not stop you.
- If the pull request has commits newer than the walkthrough, the approval is refused. Build the walkthrough again first. On GitHub and Bitbucket this is checked just before approving, so a commit pushed at that very moment can be missed.
- An approval has no message. Requesting changes, withdrawing an approval and seeing who has approved have to be done on the site.

To open several walkthroughs in one running app instead, save the data with `--json pr-123.walkthrough.json`, start the app with `npm --prefix ~/.local/share/prwalk/ui run preview`, open the address it prints, and choose the file.

The file and your read marks stay in your browser. Nothing is uploaded, except a comment you post or an approval you give. Marks belong to one pair of commits, so a pull request with new commits starts unread.

## How to read the page

1. Start with the application map. Cards with a dark outline are parts this change touches, and each numbered line is a flow. Select a part to see its files and changes. With several flows, pick one above the map and the others fade.
2. The list of flows under it is the table of contents, with the same numbers and colours.
3. Read "Changes outside any flow" for changes that sit on no one path, such as a moved helper, tests of code in no flow, or tooling. The grouping and its reasons are the agent's.
4. Read "Flow start not found" and "Not placed" next. Those are changes the tool could not explain, and they are yours to read in the code.
5. For each flow, start with the map. A "+" is a new step, a thick ring is a changed one, a grey cross was only on the old route, and a yellow "?" is yours to look at. Select a step to see its code. Then read Before and After side by side, then the cases and callers. Each statement has the code it quotes under it, as a file you can close. Read it, or follow "View on GitHub", for anything that matters.
6. A region tagged "not described" was grouped into a flow, but no statement points at it. Read its diff.

## What the checks do and do not prove

- **Quotes.** A statement is kept only if the code it quotes exists at the stated file and commit (only indentation and line breaks may differ), and the page then shows those lines as they are in the file, not as the AI retold them. This catches invented code. It does not catch a statement that misreads real code.
- **The map.** Each named step quotes code that passed the same check, and code, not the AI, works out whether it is new, changed or removed. A step whose quote is not found stays as an unnamed "?". A condition whose quote is not found is not shown. The order of the steps, and which step leads to which, is the AI's reading and is not checked. "Code unchanged" is about the quoted lines only. Changed regions that no step points at are listed under the map.
- **The application map.** The AI chooses the parts, names them and says which files each holds. Code works out the rest: which parts are new, changed or removed, which changes fall in each, and which flows pass through. A connection between parts is drawn only if the line quoted for it exists in the code of one of the two; what the AI left off the map is not known. The caption says how many files the map covers, and a change in a file outside every part is shown in a yellow box under the map.
- **Coverage.** The account of changed regions is computed by code, never by the AI. A region the AI skips shows up under "Not placed".
- **No behavioural effect.** Only changes that are identical apart from comments and layout land here, and only for TypeScript, JavaScript, and Python. A moved statement, a symlink, a mode change, and a comment that steers a tool (lint, type, coverage, or scanner directives) all count as behaviour. Renames, lockfiles, migrations, snapshots, and generated files are never called harmless. "Generated" means only that the path or the file's header says so.
- **Callers.** "Callers found" is what the AI read and cited. "Possible references" are name matches. Neither is a complete list.

## What leaves your machine

The code of the pull request is read by the coding agent you chose, so it goes to the same AI service your coding agent already uses. With `--serve`, the comments you post and the approval you give go to the pull request's own site. Your Bitbucket token is sent only to Bitbucket. GitHub, GitLab and Bitbucket tokens in your environment are not passed to the coding agent. Nothing else is sent anywhere.

## Safety

The tool is built to run on code you have not read yet.

- It never checks out or runs code from the pull request. Files are written from git objects, so no git hook, filter, submodule, or symlink in the pull request can act.
- The AI agent starts in a directory of its own, never in the code. What else holds it back depends on the agent:
  - **Claude Code** runs in its restricted mode. It has file reading and search only, no shell, no network, none of your settings or connected tools, and it can read only the two copies of the code.
  - **Codex** reads files by running shell commands, inside its own sandbox. The commands have no network, cannot change your files, and can read only the two copies of the code and the system's own files. On macOS the sandbox leaves `/tmp` open for reading and writing. Web search, plugins, hooks and your Codex settings are off. A Codex version that does not know these limits stops with an error.
  - **Cursor** has no such mode. The tool asks for its read-only mode and sandbox, and denies shell, file writes, web and connected tools. But Cursor users report that its search tools ignore limits on reading, so hidden instructions in a pull request could make it open your private files and send them to its AI service. Common places for keys and passwords, such as `~/.ssh`, are denied, but the search tools may ignore that too. Your own Cursor plugins and hooks may still run. So `prwalk` refuses `--agent cursor` unless you add `--allow-unrestricted-reads`; do that only for code you trust. None of this has been tested here.
- Your own checkout is never touched. Everything lives under `~/.cache/prwalk` (set `PRWALK_CACHE` to move it).

## Limits of this version

- github.com, gitlab.com and bitbucket.org only, not servers a company runs itself. TypeScript or JavaScript on Node, and Python.
- The AI groups and words things differently each time it is asked. So its answers are saved under `~/.cache/prwalk` and reused: running again on the same commits gives the same page without new AI calls. New commits, different documents, or a newer version of this tool ask again. `--fresh` forces it.
- One grouping pass must hold all changed regions. Above the limit the tool stops and says so; raise it with `--max-regions-bytes`.
- Documentation (`.md`, `.rst`, `.adoc`, an `.mdx` page that is prose plus plain components, with no import, export or `{expression}` anywhere in the file) and images (including an `.svg` with nothing in it that can run or load other content) are listed in their own section and are not sent to the AI. Other binary files, and text files that tools read such as `requirements.txt`, are not treated as documentation.
- No framework-specific knowledge of routes or signals. Entry points are whatever the AI can find and quote.

## Tests

```bash
npm test
```

```bash
npm --prefix ui test
```

No test calls an AI model or the network. After a change to the data `--json` writes, run `npm --prefix ui run sample` to rebuild the app's sample, which its tests also use, and the copy in `example/`.

## Licence

Copyright (C) 2026 Sanju. Licensed under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`).

You may use, change and share `prwalk`. If you distribute a changed version, or let others use one over a network, you must offer those users its source code under the same licence.

If you add a feature, please also open a pull request here, so everyone gets it.
