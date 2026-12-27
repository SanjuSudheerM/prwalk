# Security

`prwalk` reads code you have not reviewed and uses your sign-ins for GitHub, GitLab and Bitbucket, so reports are welcome.

## Report a problem

Please do not open a public issue. [Report it privately on GitHub](https://github.com/SanjuSudheerM/prwalk/security/advisories/new).

Say what can happen, how to make it happen, and which commit and coding agent you used. Leave out real tokens and private code.

Fixes are made on `main` only, so check that the problem is still there on the latest commit.

## What counts

For example, a pull request that can:

- run its own code on the reader's machine
- make a script run in a page `prwalk` builds, or make the page load something from the network
- read files or tokens it should not reach
- post a comment or approve without the person choosing to

The README says [what is held back and what is not](README.md#safety), including the known limits of Codex and Cursor. A way around a limit it promises is a security problem. A statement that misreads the code is an ordinary bug, so open an issue for that.
