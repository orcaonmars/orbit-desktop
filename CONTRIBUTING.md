# Contributing to Orbit Desktop

Pick a [good first issue](https://github.com/orcaonmars/orbit-desktop/labels/good%20first%20issue)
or [describe a problem](https://github.com/orcaonmars/orbit-desktop/issues/new/choose).
Check existing issues and pull requests first. Please follow the
[code of conduct](CODE_OF_CONDUCT.md). For a larger change, describe the
workflow you want to improve before writing code.

## Try a change

Fork the repository, clone your fork and make a branch from current `main`.
Use Node.js 24 and npm 11. On Windows x64, run these in the project folder:

```sh
npm ci --ignore-scripts
npm test -- test/chat-search.test.ts
npm run build
npm start
```

The first launch downloads the pinned Electron runtime. Choose **Skip setup** to
explore without connecting an account. The example search test uses local fixtures.

- UI lives in `src/ui/`, desktop services in `src/main/`, and tests in `test/`.
  Match the [design guide](docs/DESIGN.md) and keep keyboard focus visible at 200% text.
- For the [landing page](docs/index.html), serve `docs/` locally, e.g.
  `python -m http.server 8000 --bind 127.0.0.1 --directory docs`.
  Open `http://127.0.0.1:8000/`. Use relative asset paths, check a narrow window
  and play the demo. Run `npm test -- test/desktop-pages.test.ts`.
- Use synthetic examples. Never include credentials, pairing data, personal details,
  real chats, full logs or private paths in issues, test fixtures or captures.
  Do not post security-sensitive details in a public issue.

For [Windows test builds](https://github.com/orcaonmars/orbit-desktop/actions/workflows/windows-package.yml?query=branch%3Amain),
sign in to GitHub and open a successful run on `main`. For everyday use, download
the [latest release](https://github.com/orcaonmars/orbit-desktop/releases/latest).

## Open a pull request

One change per PR. Add a focused regression test for each fix or feature.
For code changes, run `npm test`, `npm run lint` and `npm run build`.
For docs, preview the result and check links and `git diff --check`.
Link the issue, describe the before and after, and list the checks you ran.
Use demo data for UI comparisons. Say which Windows or device checks still need
a person. Wait for CI and investigate failures rather than rerunning until green.

Contributions are accepted under [AGPL-3.0](LICENSE), the same license as Orbit.

A new blank issue can start with `Bug:`, `Feature:` or `Question:` to pick a label.
The forms already label their reports. Unmarked titles are left for a maintainer.
