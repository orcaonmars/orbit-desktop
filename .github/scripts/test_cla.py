"""Run the contributor agreement step against invented pull requests, without network access."""
import json
import os
import subprocess
import textwrap
from pathlib import Path
from unittest.mock import mock_open, patch

root = Path(__file__).resolve().parents[2]
workflow = (root / ".github/workflows/cla.yml").read_text(encoding="utf-8")
code = textwrap.dedent(workflow.split("        run: |\n", 1)[1])
PHRASE = "I have read the Orbit CLA and I agree to it."
BOT = "github-actions[bot]"
# The step has write access, so it must never fetch or run code from the pull request, or paste event text into itself.
assert "- uses:" not in workflow and " uses:" not in workflow and "contents: write" not in workflow and "${{" not in code
assert f"> {PHRASE}\n" in (root / "CLA.md").read_text(encoding="utf-8") and workflow.count(PHRASE) == 2


def note(login, body):
    return {"user": {"login": login}, "body": body, "html_url": "https://example.test/1", "created_at": "2026-12-30T00:00:00Z"}


def run(opener, authors, comments=(), new=None, count=1):
    """Returns the status the step sets and the comments it posts."""
    pull = {"number": 7, "user": {"login": opener}, "commits": count, "head": {"sha": "abc"}}
    event = {"issue": {"number": 7}, "comment": new} if new else {"pull_request": pull}
    listed = list(comments) + ([new] if new else [])
    status, posted = {}, []

    def gh(command, **options):
        assert command[:2] == ["gh", "api"] and options["check"] is True
        path = command[2].removeprefix("repos/example/project/")
        fields = dict(part.split("=", 1) for part in command[3:] if "=" in part)
        if path == "pulls/7":
            answer = pull
        elif path.startswith("pulls/7/commits"):
            answer = [[{"author": name and {"login": name}} for name in authors]]
        elif path.startswith("issues/7/comments?"):
            answer = [listed[:1], listed[1:]]
        elif path == "issues/7/comments":
            posted.append(fields["body"])
            answer = {}
        else:
            assert path == "statuses/abc" and fields["context"] == "CLA"
            status.update(fields)
            answer = {}
        return subprocess.CompletedProcess(command, 0, json.dumps(answer))

    env = {"GITHUB_EVENT_PATH": "fixture.json", "GITHUB_REPOSITORY": "example/project", "GITHUB_SHA": "def"}
    with patch.dict(os.environ, env), patch("builtins.open", mock_open(read_data=json.dumps(event))), \
            patch.object(subprocess, "run", gh), patch("builtins.print"):
        exec(code, {})
    return status["state"], posted


assert run("orcaonmars", ["orcaonmars"]) == ("success", [])
assert run("dependabot[bot]", ["dependabot[bot]"]) == ("success", [])

state, posted = run("ann", ["ann", None])
assert state == "failure" and len(posted) == 1 and "@ann" in posted[0] and PHRASE in posted[0]
# Its own request contains the sentence, but only the contributor's comment counts, and it asks once.
assert run("ann", ["ann"], [note(BOT, posted[0])]) == ("failure", [])

state, posted = run("ann", ["ann"], new=note("ann", f"Sure!\r\n{PHRASE}\r\n"))
assert state == "success" and len(posted) == 1 and posted[0].count("Recorded: @ann") == 1 and "/blob/def/CLA.md" in posted[0]
assert run("ann", ["ann"], [note("ann", PHRASE)]) == ("success", [])

# Someone else's agreement, a quotation or a changed sentence isn't agreement.
for who, body in (("bob", PHRASE), ("ann", "> " + PHRASE), ("ann", PHRASE.replace("I agree", "I don't agree"))):
    assert run("ann", ["ann"], [note(BOT, "<!-- orbit-cla -->")], new=note(who, body)) == ("failure", []), (who, body)

# Every author has to agree, also when the owner opened the pull request.
assert run("ann", ["ann", "bob"], [note("ann", PHRASE)])[0] == "failure"
assert run("ann", ["ann", "bob"], [note("ann", PHRASE), note("bob", PHRASE)])[0] == "success"
assert run("orcaonmars", ["orcaonmars", "bob"])[0] == "failure"
assert run("orcaonmars", ["orcaonmars"], count=251)[0] == "failure"
print("Contributor agreement checks passed.")
