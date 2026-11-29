# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for security problems. Use GitHub's private reporting
instead: on the repository page, go to **Security → Report a vulnerability**. Include what you
found, how to reproduce it, and what an attacker could do with it.

You'll get an answer within a week. Once a fix is released, we'll credit you in the release
notes unless you'd rather stay anonymous.

## Supported versions

RooTeX is young; only the latest release receives security fixes.

## What to know when running RooTeX

- **Compiling LaTeX runs code.** Without the sandbox (`COMPILE_SANDBOX=none`, the default),
  TeX runs on the host with shell-escape off and file access limited to the project. That is
  meant for groups that trust each other. If people you don't know can create accounts, use the
  Docker sandbox (`docker-compose.sandbox.yml`), which runs each compile in a throwaway
  container without network access.
- **Email addresses are not verified yet.** Keep sign-up on "invitation only" or "email
  domain" mode.
- **Serve RooTeX over HTTPS** when it is reachable from the internet, and set
  `SECURE_COOKIES=true`.
- **Grammar checking** with the public LanguageTool service sends the paragraphs being checked
  to languagetool.org. Use your own LanguageTool server for confidential documents.

Reports about any of these are still welcome if you find a way around the stated protections.
