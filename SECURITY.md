# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

- **GitHub:** use [private vulnerability reporting](https://github.com/omnifla/verity/security/advisories/new).
- **Email:** omnifla@estrogen.delivery

Include what you found, how to reproduce it (a small file or snippet is ideal) and which version you tested. We'll reply as soon as we can, work on a fix with you, and credit you in the release notes if you'd like.

## What counts

- A crafted image, audio, video or text input that crashes verity, hangs it, or uses unbounded memory.
- A flaw in model downloading or caching, such as skipping the SHA-256 check, writing outside the cache folder, or fetching an unexpected file.
- A bad `verity.json` or model config that gets past validation and causes harm.
- Anything that makes verity run code it shouldn't.

## What doesn't

A wrong verdict, or a model missing a fake or flagging a real photo, is an accuracy problem, not a vulnerability. Please open a normal [issue](https://github.com/omnifla/verity/issues) for those.

## Supported versions

Only the latest release gets fixes.
