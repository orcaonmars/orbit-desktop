# Fleet and Task Continuity plan

Fleet lead rounds come first. The goal is one conversation that plans the work, keeps it moving, and asks for a decision only when it cannot safely answer from the approved goal, plan, or workspace.

## Where things stand

The Fleet lead now runs end to end on the PC: one goal, one exact plan approval, isolated workers, a separate candidate branch and a final PC review. It keeps a cap for the whole run, continues after a restart from accepted work, and lets a paired phone view, approve, decline, stop or continue it. Full autonomy is a separate setting, off by default. See [Fleet lead](../HANDOFF.md#fleet-lead) for its limits. Workers still can't run tests, the lead and workers share one model, and there is no hosted-model or physical-phone check yet.

**Plan a goal** is still a separate workflow. The user reviews the plan before starting; the PC checks task scopes and reviews edits and combined results. The Android companion can already show existing plans and tasks. [Task Continuity](CONTINUITY.md) can keep supported tasks moving, but this does not mean an in-flight lead job can resume after a crash.

The live lead uses its own small engine. These earlier foundations are on main but not connected to it. Decide whether to remove them:

- [#292](https://github.com/orcaonmars/orbit-desktop/pull/292) models plan revisions, worker attempts, review and the wait for final PC review. It does not dispatch.
- [#299](https://github.com/orcaonmars/orbit-desktop/pull/299) uses one budget ledger and associates each receipt with its original attempt.
- [#301](https://github.com/orcaonmars/orbit-desktop/pull/301) tests checkpoint ordering with a fake storage cell. It does not provide production restart.
- [#302](https://github.com/orcaonmars/orbit-desktop/pull/302) adds the unwired timeline and worker disclosure. [#304](https://github.com/orcaonmars/orbit-desktop/pull/304) adds the read-only projection without paths, prompts, provider output or tool logs.

## Original rounds, in order

These describe the intent before the lead was enabled. Where they differ, [Where things stand](#where-things-stand) is current.

1. **Trusted lead on the PC, off by default.** Show the goal, task inputs and outputs, nonoverlapping file scopes, model choices, a cost estimate, and whole-job spending and time caps in addition to each task’s caps before asking for one exact plan approval. Keep the lead's conversation short and worker details available on demand. Add bounded dispatch only after workspace and budget checks can be verified. Support local models and every supported provider. Choose and pin the lead and worker models independently; do not silently switch destinations. Keep later questions, retries and steering tied to the current goal and record why decisions changed.
2. **Safe continuation within that run.** Have the lead review each result, run the tests, combine accepted work on the goal branch, and resolve ordinary conflicts within scope. Existing PC gates still apply to edits. Keep missing receipts reserved; never assume a restart can replay an ambiguous attempt. Pause for risk, scope or budget changes. The user still confirms the exact candidate before the final merge into their branch on the PC.

   In the isolated PC test, a candidate is built from the reviewed commit even after a branch switch. Its result shows that full commit ID. Creating it does not apply changes to either branch or grant permission to do so; applying requires a new PC review. A reopened session shows only the last observed status, not a usable result or a reusable approval. The same fixture shows a real overlapping addition, reviews a proposed result against an exact target snapshot, and prepares a separate preview without applying it. The result shows the original candidate and target snapshot, even if the checkout moves during preparation. A future apply must start a new PC review against the then-current target. This is a fixed test case, not an enabled lead or a general conflict resolver.

3. **Typed phone review.** Add a redacted timeline first. Then allow a paired phone to approve the exact plan it can fully show and answer specific questions. An ordinary chat reply is not an approval. Editing approvals and the final merge stay on the PC.
4. **Test before enabling.** Use fake providers and synthetic projects to prove one plan approval, dispatch, independent worker progress, failure and re-plan, a real candidate conflict, and final review. Include cap/deadline, stale phone responses, stop/restart and duplicate-receipt cases. Keep the setting off by default. Only a passing, complete fake-provider end-to-end flow can justify changing that default. Follow [DESIGN.md](DESIGN.md) and add Simplified Chinese for each display label.

**Task Continuity after the lead rounds:** make loss of connection, stale drafts and overlapping PC/phone changes explicit. Prove which checkpoint can safely resume and which needs review. Then add a compact history and portable export with clear scope. Do not claim crash recovery or physical pairing until separately verified.
