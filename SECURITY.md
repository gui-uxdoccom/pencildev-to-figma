# Security Policy

## Reporting a vulnerability

If you discover a security vulnerability in this plugin, please report it responsibly.

**Do not open a public issue.** Instead, use GitHub's [private vulnerability reporting](https://github.com/gui-uxdoccom/pencildev-to-figma/security/advisories/new), which only the maintainer can see.

Include:
- Description of the vulnerability
- Steps to reproduce
- Potential impact
- Suggested fix (if you have one)

## Scope

This plugin runs entirely client-side within Figma's plugin sandbox. It:

- **Does not** store or transmit user data to external servers
- **Does not** use OAuth or authentication tokens
- **Does not** have a backend or database
- **Does** fetch images from URLs referenced in `.pen` files (any domain)
- **Does** process user-uploaded `.pen` files (JSON) in the browser

## Known considerations

- **Network access** is set to `"*"` (all domains) because `.pen` files can reference images hosted anywhere. The plugin only fetches image URLs found in the design file.
- **`.pen` files are user-provided JSON** — the plugin validates structure before processing but treats the file as trusted input from the user who uploaded it.

## Supported versions

Only the latest release receives fixes.

| Version | Supported |
|---------|-----------|
| Latest release | Yes |
| Anything older | No  |

## What to expect

This is a small project maintained by one person in their spare time, so there is no guaranteed response time. You can usually expect a reply within a couple of weeks. If the problem is confirmed, it is fixed in a new release, with credit to you in the changelog unless you prefer to stay anonymous.
