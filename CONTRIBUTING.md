# Contributing

Bug reports and pull requests are welcome. For a large change, open an issue first so we can agree on it before you write it. Report security problems [privately](SECURITY.md).

## Set up

You need Node 22.12 or later, `git` and `python3`. The tests in `ui/` need Node 22.22.2 or later.

```bash
git clone https://github.com/SanjuSudheerM/prwalk.git
cd prwalk
npm install
```

`npm install` also builds the app in `ui/`. Run your copy with `node bin/prwalk.js`.

## Test

```bash
npm test
npm --prefix ui test
```

No test calls an AI model or the network. The same tests run on every pull request.

- After a change in `ui/`, run `npm --prefix ui run build`. The command uses the built app.
- After a change to the data `--json` writes, run `npm --prefix ui run sample`.

## Pull requests

- Keep each one to a single change, and say why it is needed.
- Add a test for behaviour you add or fix.
- Never include real tokens, or code from a private repository, in tests, samples or screenshots.
- Keep to the rules the tool rests on: it never runs code from a pull request, never posts or approves by itself, and shows no statement whose quote was not found in the code.

Contributions are accepted under the project's licence, [AGPL-3.0-only](LICENSE).
