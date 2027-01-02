# Code signing policy

**Status:** Pagoda's downloads are not signed yet. This page is the policy for signing them, and for an application to
SignPath Foundation, which gives open-source projects a free certificate. No application has been accepted.
Until the release notes say otherwise, expect a Windows warning and check the file against `SHA256SUMS.txt`.

Once the project is accepted, this applies to every signed release:

> Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)

## Team roles

| Role | Who | What it means |
| --- | --- | --- |
| Authors | [Orcaonmars](https://github.com/orcaonmars) | May change the source code without another review. |
| Reviewers | [Orcaonmars](https://github.com/orcaonmars) | Reviews every change proposed by anyone else before it is merged. |
| Approvers | [Orcaonmars](https://github.com/orcaonmars) | Decides for each release whether it may be signed. |

Everyone with a role must use multi-factor authentication on GitHub and SignPath.

## What gets signed

- Only Pagoda's own files, built from this repository by [GitHub Actions](https://github.com/orcaonmars/orbit-desktop/actions)
  from a commit on `main`. Files built on someone's own computer are never signed.
- Every release needs its own manual approval. No push, pull request or schedule can approve one.
- Libraries from other open-source projects keep their own signatures, or stay unsigned inside the package. They are listed
  in the [third-party notices](../THIRD_PARTY_NOTICES.md).
- The product name is always Pagoda, and the version matches `package.json` and the release.

## Privacy

Pagoda has no account and sends the project no usage data. It sends your chats and files only to the AI providers and servers
you set up or choose to use. It connects to other systems in these cases:

- **Services you set up or use:** model providers, local model servers, web search, tools and paired phones get what a request
  needs. Read [what leaves your PC](FAQ.md) before sharing files, and the privacy policy of each service you choose.
- **Updates:** an installed Windows copy asks once whether it may check for updates. Only after a yes does it ask GitHub for a
  newer release, when it starts and every four hours, and download it. GitHub sees your IP address, as with any download. It is
  installed only when you choose to restart. Turn the checks on or off in Settings.

[How Pagoda protects your work](SECURITY.md) · [Uninstall](../INSTALL-WINDOWS.md#uninstall)

## Report a problem

If a signed file looks wrong or doesn't come from a release here, follow the [security guide](../SECURITY.md).
