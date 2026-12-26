# Maintainers

DriftSeek is a DevOps dashboard for uptime monitoring, configuration drift
detection, and recovery tooling. This file lists who maintains it and how
changes are reviewed.

## Current maintainers

| Name | GitHub | Role | Areas |
| --- | --- | --- | --- |
| Ojaswi Bhardwaj | [@ojaswi1234](https://github.com/ojaswi1234) | Creator and lead maintainer | Everything: dashboard (Next.js), APIs, drift engine, monitoring (Prometheus, Grafana, Blackbox), gRPC and realtime services, CI, and infrastructure |

DriftSeek currently has one maintainer. Outside contributors are welcome, and
their pull requests are reviewed and merged by the maintainer above.

## What maintainers do

- Triage new issues: label them, ask for missing details, and close duplicates.
- Review pull requests and give written feedback.
- Merge changes once they are ready.
- Keep the build, CI workflows, and documentation working.
- Handle security reports (see below).

## How pull requests are reviewed

1. Open an issue first for larger changes so the approach can be agreed.
2. Fork the repository, create a branch, and follow
   [CONTRIBUTING.md](CONTRIBUTING.md).
3. Before opening a pull request, run `npm run lint` and `npm run build`.
4. Describe what changed and why in the pull request description.
5. The maintainer reviews the change and may request updates. Please respond to
   review comments in the same pull request.
6. Changes are merged once review comments are resolved and CI is passing.

Response time: the maintainer aims to give a first response to issues and pull
requests within a few days. This is a best-effort goal for a volunteer-run
project, not a guarantee.

## Becoming a maintainer

There is no fixed process yet. Contributors who have had several changes merged,
review other people's work constructively, and follow the project's standards
may be invited to help maintain it. If you are interested, open an issue to
start the conversation.

## Reporting security issues

Please do not open a public issue for a security problem. Email
ojaswideep2020@gmail.com with a description and steps to reproduce, and allow
reasonable time for a fix before sharing details publicly.

## Code of conduct

All participants are expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
