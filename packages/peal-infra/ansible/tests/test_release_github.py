"""release.yml publishes a GitHub release of the app once a production
release runs, and only then: named after the day (vYYYY.MM.DD, then .2),
its highlights the changelog entries it ships, then the pull requests
since the last app tag, by the generator the site's changelog is built
with, through the operator's gh, with its discussion in Announcements.
Each entry then goes to Peal's own accounts through Peal's API, once.
Released again, a commit changes nothing; check mode publishes nothing;
the sandbox never publishes. gh and Peal's API are stand-ins here, and the
repository a synthetic one, so nothing reaches GitHub or Peal."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
import yaml

from conftest import INFRA, play_tasks, recap_of, settings

CHECK = "Check that gh may publish the app's release"
STOP = "Stop unless gh may publish the app's release"
FETCH = "Fetch the app's release tags"
LABELS = "Read the pull requests labelled no-changelog"
NAME = "Name the app's release"
READ = "Read the app's release"
NAMED = "Stop unless the app's release has a name"
DAY_READ = "Read the day an earlier run named this commit's release after"
DAYS = "Create the folder of the days releases are named after"
DAY_WRITE = "Record the day this commit's release is named after"
BEHIND = "Report a commit the newest release holds"
HISTORY = "Write the releases the site's changelog shows"
VIEW = "Read whether GitHub has the app's release"
PUBLISH = "Publish the app's release on GitHub"
REPORT = "Report the app's release check mode leaves out"
DECIDE = "Decide whether Peal's accounts get the release's entries"
UNSET = "Report why Peal's accounts are not given the release's entries"
POST = "Publish the release's entries on Peal's accounts"
REFUSED = "Report the entries Peal did not publish"
TASKS = [
    CHECK, STOP, FETCH, LABELS, DAY_READ, NAME, READ, NAMED, DAYS, DAY_WRITE, BEHIND, HISTORY,
    VIEW, PUBLISH, DECIDE, REPORT, UNSET, POST, REFUSED,
]

SITE = INFRA.parent.parent / "peal-site"
BUN = shutil.which("bun")
SCRIPT = SITE / "scripts" / "changelog.ts"
ENTRIES = "packages/peal-site/src/content/changelog"
DAY = "2026-11-16"
# Made up, and shaped like no real key.
API_KEY = "peal_synthetic_changelog_key"

pytestmark = pytest.mark.skipif(BUN is None, reason="Bun is not installed")

# gh as the release needs it: `api` answers whether the account may push,
# `pr list` the pull requests labelled no-changelog, `release view` whether
# GitHub has a release, and `release create` makes one, and its tag in the
# remote, as GitHub does. Each call is logged.
FAKE_GH = """#!{python}
import json, pathlib, subprocess, sys
state = pathlib.Path({state!r})
args = sys.argv[1:]
stdin = sys.stdin.read() if "--notes-file" in args else ""
with (state / "calls.jsonl").open("a") as log:
    log.write(json.dumps({{"args": args, "stdin": stdin}}) + "\\n")
if args[0] == "api":
    print((state / "push").read_text().strip())
elif args[:2] == ["pr", "list"]:
    assert args[args.index("--label") + 1] == "no-changelog"
    labelled = state / "labelled"
    print(labelled.read_text().strip() if labelled.exists() else "")
elif args[:2] == ["release", "view"]:
    if (state / "fail").exists():
        sys.stderr.write("HTTP 502: Bad Gateway\\n")
        sys.exit(1)
    if not (state / "releases" / args[2]).exists():
        sys.stderr.write("release not found\\n")
        sys.exit(1)
    print(json.dumps({{"tagName": args[2]}}))
elif args[:2] == ["release", "create"]:
    (state / "releases" / args[2]).write_text(stdin)
    target = args[args.index("--target") + 1]
    tags = subprocess.run(["git", "--git-dir", {remote!r}, "tag", "--list", args[2]], capture_output=True, text=True, check=True)
    if not tags.stdout.strip():
        subprocess.run(["git", "--git-dir", {remote!r}, "tag", args[2], target], check=True)
else:
    sys.exit(2)
"""


class FakePeal:
    """Peal's API as the release calls it: POST /api/v1/posts, answered
    with `status`, or a channel's own in `refusing`, each request kept."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.status = 201
        self.refusing: dict[str, int] = {}
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                request = {
                    "path": self.path,
                    "headers": {name.lower(): value for name, value in self.headers.items()},
                    "body": json.loads(self.rfile.read(length) or b"{}"),
                }
                fake.requests.append(request)
                [channel] = request["body"]["channelIds"]
                body = json.dumps({"id": "post_synthetic"}).encode()
                self.send_response(fake.refusing.get(channel, fake.status))
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args: Any) -> None:
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/api/v1"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


def _git(folder: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=Synthetic", "-c", "user.email=synthetic@example.test", "-c", "commit.gpgsign=false", *args],
        cwd=folder,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


class Release:
    """A synthetic repository on a remote, its checkout, a gh that stands
    in for GitHub, and a Peal that stands in for Peal's API."""

    def __init__(self, tmp_path: Path, peal: FakePeal) -> None:
        self.tmp_path = tmp_path
        self.peal = peal
        self.remote = tmp_path / "remote.git"
        self.local = tmp_path / "release"
        self.checkout = self.local / "checkout"
        self.state = tmp_path / "gh"
        (self.state / "releases").mkdir(parents=True)
        (self.state / "push").write_text("true\n")
        _git(tmp_path, "init", "--quiet", "--bare", "--initial-branch=main", str(self.remote))
        self.checkout.mkdir(parents=True)
        _git(self.checkout, "init", "--quiet", "--initial-branch=main")
        _git(self.checkout, "remote", "add", "origin", str(self.remote))
        (self.checkout / "packages" / "peal-site").mkdir(parents=True)
        self.gh = tmp_path / "fake-gh"
        self.gh.write_text(FAKE_GH.format(python=sys.executable, state=str(self.state), remote=str(self.remote)))
        self.gh.chmod(0o755)

    def commit(self, *subjects: str) -> str:
        for subject in subjects:
            _git(self.checkout, "commit", "--quiet", "--allow-empty", "--message", subject)
        _git(self.checkout, "push", "--quiet", "origin", "main")
        return _git(self.checkout, "rev-parse", "HEAD")

    def entry(self, name: str, title: str, post: str | None, subject: str) -> str:
        """Commits an entry in English and in French, as a pull request."""
        for locale in ("en", "fr"):
            folder = self.checkout / ENTRIES / locale
            folder.mkdir(parents=True, exist_ok=True)
            lines = ["---", f"title: {title}", f"date: {name[:10]}", f"summary: What {title} brings."]
            if post is not None and locale == "en":
                lines.append(f"post: {post}")
            (folder / f"{name}.md").write_text("\n".join([*lines, "---", "", "The body.", ""]))
        _git(self.checkout, "add", ENTRIES)
        _git(self.checkout, "commit", "--quiet", "--message", subject)
        _git(self.checkout, "push", "--quiet", "origin", "main")
        return _git(self.checkout, "rev-parse", "HEAD")

    def run(
        self,
        commit: str,
        *,
        github: bool = True,
        check: bool = False,
        day: str = DAY,
        key: str = API_KEY,
        targets: list[str] | None = None,
    ) -> subprocess.CompletedProcess[str]:
        return play_tasks(
            self.tmp_path,
            "peal_release",
            TASKS,
            check=check,
            peal_release_github=github,
            peal_release_github_repo="peal-social/peal",
            peal_release_discussion_category="Announcements",
            peal_release_repo_url=str(self.remote),
            peal_release_local_dir=str(self.local),
            peal_release_checkout={"after": commit, "before": commit},
            peal_release_changelog_script=str(SCRIPT),
            peal_release_site_origin="https://peal.example",
            peal_release_bun=BUN,
            peal_release_gh=str(self.gh),
            peal_release_date=day,
            peal_release_changelog_api_url=self.peal.url,
            peal_release_changelog_api_key=key,
            peal_release_changelog_targets=["channel_synthetic_x"] if targets is None else targets,
        )

    def calls(self) -> list[dict[str, Any]]:
        log = self.state / "calls.jsonl"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def created(self) -> list[dict[str, Any]]:
        return [call for call in self.calls() if call["args"][:2] == ["release", "create"]]

    def shipped(self) -> dict[str, Any]:
        return json.loads((self.checkout / "packages" / "peal-site" / "changelog.json").read_text())


@pytest.fixture
def peal() -> Iterator[FakePeal]:
    fake = FakePeal()
    yield fake
    fake.close()


@pytest.fixture
def release(tmp_path: Path, peal: FakePeal) -> Release:
    return Release(tmp_path, peal)


def _ok(ran: subprocess.CompletedProcess[str]) -> dict[str, int]:
    assert ran.returncode == 0, ran.stdout + ran.stderr
    return recap_of(ran)


# The first release's summary, as first-release.ts writes it between backquotes.
FIRST_RELEASE = (SITE / "src" / "changelog" / "first-release.ts").read_text().split("`")[1]


def test_the_first_release_publishes_the_summary_written_by_hand_and_its_discussion(release: Release) -> None:
    commit = release.commit(
        "chore: set up the workspace",
        "feat(sdk): generate the clients (#1)",
        "fix(web): keep the time zone (#3)",
    )

    recap = _ok(release.run(commit))

    [created] = release.created()
    assert created["args"] == [
        "release", "create", "v2026.11.16", "--repo", "peal-social/peal", "--target", commit,
        "--title", "v2026.11.16", "--notes-file", "-", "--latest",
        "--discussion-category", "Announcements",
    ]
    # The command module adds a newline to what it writes on stdin.
    assert created["stdin"] == f"{FIRST_RELEASE}\n\n"
    assert recap["changed"] == 1
    [first] = release.shipped()["releases"]
    assert first["tag"] == "v2026.11.16"
    assert first["highlights"] == []
    assert release.peal.requests == []


def test_a_release_opens_on_its_entries_and_posts_each_on_peal_once(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    release.entry("2026-11-16-public-roadmap", "The roadmap is public", "See what we build next.", "docs: an entry (#2)")
    commit = release.entry("2026-11-16-no-post", "Without a post", None, "feat: listed (#3)")

    ran = release.run(commit)
    recap = _ok(ran)

    second = release.created()[1]
    assert second["stdin"] == (
        "## Highlights\n\n"
        "### [The roadmap is public](https://peal.example/changelog#public-roadmap)\n\nWhat The roadmap is public brings.\n\n"
        "### [Without a post](https://peal.example/changelog#no-post)\n\nWhat Without a post brings.\n\n"
        "## Features\n\n- Listed ([#3](https://github.com/peal-social/peal/pull/3))\n\n"
    )
    [request] = release.peal.requests
    assert request["path"] == "/api/v1/posts"
    assert request["headers"]["authorization"] == f"Bearer {API_KEY}"
    assert request["headers"]["idempotency-key"] == "changelog-public-roadmap-channel_synthetic_x"
    assert request["body"] == {
        "channelIds": ["channel_synthetic_x"],
        "content": {
            "text": "See what we build next. https://peal.example/changelog#public-roadmap",
            "media": [],
            "overrides": [],
        },
        "when": {"_tag": "now"},
    }
    # The GitHub release and the one post.
    assert recap["changed"] == 2
    assert API_KEY not in ran.stdout + ran.stderr
    [newest, _] = release.shipped()["releases"]
    assert newest["highlights"] == ["public-roadmap", "no-post"]

    again = _ok(release.run(commit, day="2026-11-17"))

    assert len(release.peal.requests) == 1
    assert again["changed"] == 0


def test_a_post_peal_refuses_warns_and_the_release_goes_on(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.entry("2026-11-16-refused", "Refused", "A post.", "docs: an entry (#2)")
    release.peal.status = 500

    ran = release.run(commit)

    recap = _ok(ran)
    assert recap["failed"] == 0
    said = " ".join(ran.stdout.split())
    assert "Peal did not confirm the entry refused on channel channel_synthetic_x (HTTP 500)" in said
    assert "look at the workspace's posts" in said
    assert "changelog-refused-channel_synthetic_x" in said
    assert API_KEY not in ran.stdout + ran.stderr
    assert len(release.created()) == 2


def test_peal_out_of_reach_warns_and_the_release_goes_on(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.entry("2026-11-16-unreachable", "Unreachable", "A post.", "docs: an entry (#2)")
    release.peal.close()

    ran = release.run(commit)

    _ok(ran)
    said = " ".join(ran.stdout.split())
    assert "Peal did not confirm the entry unreachable on channel channel_synthetic_x (HTTP -1)" in said
    assert "It may have been made" in said


@pytest.mark.parametrize(
    ("key", "targets", "says"),
    [
        ("", ["channel_synthetic_x"], "the vault has no peal_release_changelog_api_key"),
        (API_KEY, [], "peal_release_changelog_targets names no channel"),
    ],
    ids=["no-key", "no-targets"],
)
def test_without_a_key_or_targets_nothing_is_posted_and_the_release_says_so(
    release: Release, key: str, targets: list[str], says: str
) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.entry("2026-11-16-entry", "An entry", "A post.", "docs: an entry (#2)")

    ran = release.run(commit, key=key, targets=targets)

    _ok(ran)
    assert release.peal.requests == []
    assert says in ran.stdout
    assert len(release.created()) == 2


def test_a_release_leaves_out_the_pull_requests_labelled_no_changelog(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.commit("feat: listed (#2)", "fix: unlisted (#3)", "feat: another unlisted (U4) (#4)")
    (release.state / "labelled").write_text("3\n4\n")

    _ok(release.run(commit))

    second = release.created()[1]
    assert second["stdin"] == "## Features\n\n- Listed ([#2](https://github.com/peal-social/peal/pull/2))\n\n"


def test_releasing_the_same_commit_again_changes_nothing(release: Release) -> None:
    commit = release.commit("feat: a feature (#1)")
    _ok(release.run(commit))

    recap = _ok(release.run(commit, day="2026-11-17"))

    assert len(release.created()) == 1
    assert recap["changed"] == 0
    assert [found["tag"] for found in release.shipped()["releases"]] == ["v2026.11.16"]


def test_a_tag_without_its_release_gets_the_release(release: Release) -> None:
    commit = release.commit("feat: a feature (#1)")
    _git(release.tmp_path, "--git-dir", str(release.remote), "tag", "v2026.11.15", commit)

    _ok(release.run(commit))

    [created] = release.created()
    assert created["args"][2] == "v2026.11.15"


def test_a_second_release_that_day_takes_the_next_name_and_the_new_pull_requests(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.commit("perf: fewer queries (#2)", "fix(security): check the origin (#3)")

    _ok(release.run(commit))

    second = release.created()[1]
    assert second["args"][2] == "v2026.11.16.2"
    assert second["stdin"] == (
        "## Performance\n\n- Fewer queries ([#2](https://github.com/peal-social/peal/pull/2))\n\n"
        "## Security\n\n- Check the origin ([#3](https://github.com/peal-social/peal/pull/3))\n\n"
    )
    assert [found["tag"] for found in release.shipped()["releases"]] == ["v2026.11.16.2", "v2026.11.16"]


def test_check_mode_publishes_posts_and_writes_nothing(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    (release.checkout / "packages" / "peal-site" / "changelog.json").unlink()
    commit = release.entry("2026-11-16-entry", "An entry", "A post.", "docs: an entry (#2)")

    ran = release.run(commit, check=True)

    _ok(ran)
    assert len(release.created()) == 1
    assert release.peal.requests == []
    assert "The release publishes v2026.11.16.2 on GitHub" in ran.stdout
    assert "posts 1 of its entries on 1 of Peal's channels" in " ".join(ran.stdout.split())
    assert not (release.checkout / "packages" / "peal-site" / "changelog.json").exists()


def test_check_mode_says_when_the_key_would_keep_the_posts_back(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.entry("2026-11-16-entry", "An entry", "A post.", "docs: an entry (#2)")

    ran = release.run(commit, check=True, key="")

    _ok(ran)
    said = " ".join(ran.stdout.split())
    assert "posts none of its 1 entries on Peal's accounts: the vault has no peal_release_changelog_api_key" in said


def test_a_channel_that_refuses_keeps_none_of_the_others_from_the_post(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    commit = release.entry("2026-11-16-entry", "An entry", "A post.", "docs: an entry (#2)")
    release.peal.refusing["channel_synthetic_instagram"] = 422

    ran = release.run(commit, targets=["channel_synthetic_x", "channel_synthetic_instagram", "channel_synthetic_bluesky"])

    recap = _ok(ran)
    keys = [request["headers"]["idempotency-key"] for request in release.peal.requests]
    assert keys == [
        "changelog-entry-channel_synthetic_x",
        "changelog-entry-channel_synthetic_instagram",
        "changelog-entry-channel_synthetic_bluesky",
    ]
    assert [request["body"]["channelIds"] for request in release.peal.requests] == [
        ["channel_synthetic_x"],
        ["channel_synthetic_instagram"],
        ["channel_synthetic_bluesky"],
    ]
    said = " ".join(ran.stdout.split())
    assert "Peal did not confirm the entry entry on channel channel_synthetic_instagram (HTTP 422). Peal refused it: post it by hand." in said
    assert "channel_synthetic_x (HTTP" not in said
    # The GitHub release and the posts, a task each.
    assert recap["changed"] == 2


def test_a_roll_back_publishes_and_posts_nothing_and_the_next_release_repeats_nothing(release: Release) -> None:
    _ok(release.run(release.commit("feat: a feature (#1)")))
    before = release.commit("fix: a fix (#2)")
    shipped = release.entry("2026-11-16-big", "Big", "Big news.", "feat: big (#3)")
    _ok(release.run(shipped))
    assert len(release.peal.requests) == 1

    ran = release.run(before, day="2026-11-17")

    recap = _ok(ran)
    assert recap["changed"] == 0
    assert len(release.created()) == 2
    assert len(release.peal.requests) == 1
    said = " ".join(ran.stdout.split())
    assert f"{before} comes before the newest release, v2026.11.16.2" in said
    assert [found["tag"] for found in release.shipped()["releases"]] == ["v2026.11.16.2", "v2026.11.16"]

    _ok(release.run(release.commit("fix: forward (#4)"), day="2026-11-18"))

    third = release.created()[2]
    assert third["args"][2] == "v2026.11.18"
    assert third["stdin"] == "## Fixes\n\n- Forward ([#4](https://github.com/peal-social/peal/pull/4))\n\n"
    assert len(release.peal.requests) == 1


def test_a_hotfix_from_an_older_release_lists_its_own_changes_alone(release: Release) -> None:
    first = release.commit("feat: a feature (#1)")
    _ok(release.run(first))
    _ok(release.run(release.entry("2026-11-16-big", "Big", "Big news.", "feat: big (#2)")))
    _git(release.checkout, "checkout", "--quiet", "-b", "hotfix", first)
    _git(release.checkout, "commit", "--quiet", "--allow-empty", "--message", "fix: hot (#3)")
    _git(release.checkout, "push", "--quiet", "origin", "hotfix")
    hotfix = _git(release.checkout, "rev-parse", "HEAD")

    _ok(release.run(hotfix, day="2026-11-17"))

    third = release.created()[2]
    assert third["args"][2] == "v2026.11.17"
    assert third["stdin"] == "## Fixes\n\n- Hot ([#3](https://github.com/peal-social/peal/pull/3))\n\n"
    assert len(release.peal.requests) == 1


def test_a_run_on_a_later_day_keeps_the_name_an_earlier_run_gave_the_images(release: Release) -> None:
    commit = release.commit("feat: a feature (#1)")
    days = release.local / "days"
    days.mkdir()
    (days / commit).write_text("2026-11-15\n")

    _ok(release.run(commit, day="2026-11-17"))

    [created] = release.created()
    assert created["args"][2] == "v2026.11.15"


def test_a_run_records_the_day_it_named_the_release_after(release: Release) -> None:
    commit = release.commit("feat: a feature (#1)")
    (release.state / "fail").write_text("")

    assert release.run(commit).returncode != 0

    assert (release.local / "days" / commit).read_text() == f"{DAY}\n"


def test_check_mode_reports_a_commit_it_has_not_fetched(release: Release) -> None:
    release.commit("feat: a feature (#1)")

    ran = release.run("0" * 40, check=True)

    _ok(ran)
    assert release.created() == []
    assert "Check mode has not fetched" in ran.stdout


def test_the_sandbox_never_calls_gh_or_peal_and_shows_the_tagged_releases(release: Release) -> None:
    first = release.commit("feat: a feature (#1)")
    _git(release.tmp_path, "--git-dir", str(release.remote), "tag", "v2026.11.16", first)
    _git(release.checkout, "fetch", "--quiet", "--tags", "origin")
    commit = release.entry("2026-11-17-entry", "An entry", "A post.", "docs: an entry (#2)")

    recap = _ok(release.run(commit, github=False))

    assert release.calls() == []
    assert release.peal.requests == []
    assert recap["changed"] == 0
    assert [found["tag"] for found in release.shipped()["releases"]] == ["v2026.11.16"]


def test_gh_without_the_right_to_push_stops_before_anything(release: Release) -> None:
    commit = release.commit("feat: a feature (#1)")
    (release.state / "push").write_text("false\n")

    ran = release.run(commit)

    assert ran.returncode != 0
    assert "gh cannot publish a release on peal-social/peal" in ran.stdout
    assert release.created() == []
    assert not (release.checkout / "packages" / "peal-site" / "changelog.json").exists()


def test_github_answering_an_error_stops_the_release(release: Release) -> None:
    commit = release.commit("feat: a feature (#1)")
    (release.state / "fail").write_text("")

    ran = release.run(commit)

    assert ran.returncode != 0
    assert release.created() == []
    assert release.peal.requests == []


def test_production_alone_publishes_and_names_no_account_in_the_repository() -> None:
    production = settings("production")
    assert production["peal_release_github"] is True
    # The channels are off Git, in host_vars/peal-production/local.yml.
    assert "peal_release_changelog_targets" not in production
    assert "peal_release_changelog_api_key" not in production
    for group in ("sandbox", "all"):
        assert "peal_release_github" not in settings(group)
        assert "peal_release_changelog_targets" not in settings(group)
    defaults = yaml.safe_load((INFRA / "roles" / "peal_release" / "defaults" / "main.yml").read_text())
    assert defaults["peal_release_github"] is False
    assert defaults["peal_release_changelog_api_key"] == ""
    assert defaults["peal_release_changelog_targets"] == []


def test_the_key_never_reaches_the_output() -> None:
    tasks = yaml.safe_load((INFRA / "roles" / "peal_release" / "tasks" / "main.yml").read_text())
    [post] = [found for found in tasks if found.get("name") == POST]
    assert post["no_log"] is True
    assert post["failed_when"] is False


def test_the_release_is_named_before_the_build_and_published_once_it_runs() -> None:
    names = [found["name"] for found in yaml.safe_load((INFRA / "roles" / "peal_release" / "tasks" / "main.yml").read_text())]

    assert names.index(CHECK) < names.index(LABELS) < names.index(NAME) < names.index("Build and upload the images")
    assert names.index(DAY_READ) < names.index(NAME) < names.index(DAY_WRITE) < names.index("Build and upload the images")
    assert names.index(HISTORY) < names.index("Build and upload the images")
    assert names.index(CHECK) < names.index("Create the release folder")
    assert names.index("Check the app through the tunnel") < names.index(VIEW) < names.index(PUBLISH)
    assert names.index(PUBLISH) < names.index(DECIDE) < names.index(POST) < names.index(REFUSED)
    assert names.index(REFUSED) < names.index("List the releases")


def test_the_default_script_is_the_sites_generator() -> None:
    """The default path, from the playbooks' folder, names the generator."""
    playbooks = INFRA / "playbooks"
    assert (playbooks.parent.parent.parent / "peal-site" / "scripts" / "changelog.ts") == SCRIPT
    assert SCRIPT.exists()
