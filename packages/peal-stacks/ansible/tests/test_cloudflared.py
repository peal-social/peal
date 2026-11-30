"""The tunnel's routes (roles/cloudflared/templates/config.yml.j2), as
cloudflared matches requests against them: every admin surface needs a
Cloudflare Access token, however its path is written, and what outside
services call on the sandbox stays open."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

import pytest
import yaml

from conftest import INFRA, settings

ENVIRONMENTS = ["peal-production", "peal-sandbox"]


def _settings(environment: str) -> dict[str, Any]:
    return settings(environment.removeprefix("peal-"))


def _go_clean(path: str) -> str:
    """Go's path.Clean, for the rooted paths requests carry."""
    segments: list[str] = []
    for segment in path.split("/"):
        if segment in {"", "."}:
            continue
        if segment == "..":
            if segments:
                segments.pop()
            continue
        segments.append(segment)
    return "/" + "/".join(segments)


def _without_parameters(path: str) -> str:
    """The path with what follows a semicolon in each segment dropped, as
    cloudflared drops it before matching: `..;` is a dot segment there."""
    return "/".join(segment.split(";", 1)[0] for segment in path.split("/"))


def _canonical(path: str) -> str:
    """The path cloudflared matches rules against: net/url decodes it, then,
    when a rule requires Access, canonicalPathForMatching (ingress.go) drops
    each segment's parameters after a semicolon, turns backslashes into
    slashes and resolves dot segments and repeated slashes, keeping a
    trailing slash."""
    decoded = _without_parameters(unquote(path).replace("\\", "/"))
    cleaned = _go_clean(decoded)
    if decoded.endswith(("/", "/.", "/..")) and cleaned != "/":
        cleaned += "/"
    return cleaned


def _rules(rendered: Path, environment: str) -> list[dict[str, Any]]:
    return yaml.safe_load((rendered / environment / "cloudflared.yml").read_text())["ingress"]


def _go_pattern(pattern: str) -> str:
    """A rule's path as Go's regexp reads it: there `$` matches at the end
    of the path alone, where Python's matches before a trailing newline too
    (/api/client-errors%0a). The rules hold `$` only as an anchor, never
    escaped or in a class, which the assertion keeps true."""
    assert "\\$" not in pattern and not re.search(r"\[[^\]]*\$", pattern), pattern
    return pattern.replace("$", r"\Z")


def _match(rules: list[dict[str, Any]], host: str, path: str) -> int:
    """The index of the rule cloudflared serves a request with
    (Ingress.FindMatchingRule): the first whose host name and path match."""
    if any(rule.get("originRequest", {}).get("access", {}).get("required") for rule in rules):
        path = _canonical(path)
    else:
        path = unquote(path)
    for index, rule in enumerate(rules):
        if rule.get("hostname", host) == host and (
            "path" not in rule or re.search(_go_pattern(rule["path"]), path)
        ):
            return index
    return len(rules) - 1


def _audience(rule: dict[str, Any]) -> list[str]:
    access = rule.get("originRequest", {}).get("access", {})
    return access.get("audTag", []) if access.get("required") else []


def _guarded(rule: dict[str, Any], audience: str) -> bool:
    """Whether a request served by this rule needs an Access token for this
    application, or is refused."""
    return audience in _audience(rule) or rule["service"].startswith("http_status:")


# Ways of writing a path that servers read as the same path, or as one
# under it once they resolve dot segments and backslashes themselves.
def _spellings(path: str) -> list[str]:
    return [
        path,
        path.replace("/", "//"),
        path.replace("/", "/./"),
        "/x/.." + path,
        "/x/%2e%2e" + path,
        path.replace("/", "%2F").replace("%2F", "/", 1),
        "/" + path[1:].replace("/", "\\"),
        path.replace("a", "%61"),
        path.replace("admin", "ADMIN"),
        "/.well-known/oauth-authorization-server/../.." + path,
        "/api/channels/oauth/../../.." + path,
        "/x/..;" + path,
        "/..;" + path,
        "/api/channels/oauth/..;/..;/..;" + path,
        path.replace("/", ";x/").replace(";x/", "/", 1),
    ]


ADMIN_PATHS = [
    "/api/auth/admin/list-users",
    "/api/auth/admin",
    "/api/admin/users",
    "/api/admin",
    "/admin",
    "/fr/admin/x",
    # English pages are unprefixed, but Next serves them under /en too
    # wherever next-intl's proxy does not redirect, as on paths with a dot.
    "/en/admin",
    "/en/admin/users/x.y",
]


@pytest.mark.parametrize("path", [s for p in ADMIN_PATHS for s in _spellings(p)])
def test_production_admin_needs_access(rendered: Path, path: str) -> None:
    settings = _settings("peal-production")
    rules = _rules(rendered, "peal-production")
    rule = rules[_match(rules, settings["peal_hostnames"]["app"], path)]

    assert _guarded(rule, settings["cloudflare_access_aud"]["admin"]), rule


# An admin path followed by an encoded traversal, such as
# /api/admin/users/x%2F..%2F..%2F..%2F..%2Fapi%2Fhealth, resolves here to an
# open path while the routers behind keep %2F inside a segment. Decided: the
# server and the web app's proxy answer any path with an encoded slash or
# backslash, or a dot segment, 400 before routing
# (peal-contract/path-spelling), so such a path reaches nothing. The same
# holds for a semicolon, raw or encoded: /api/admin/users/..;/..;/api/health
# is /api/health here, and a user's page to the server, which refuses any
# path holding one.

REPOSITORY = INFRA.parent.parent.parent


def _pulumi_admin_paths() -> list[str]:
    """`adminPaths` of the Pulumi project (src/environment.ts): the paths
    production's Access application covers at the edge."""
    source = (INFRA.parent / "pulumi" / "src" / "environment.ts").read_text()
    listed = re.search(r"const adminPaths = \[(.*?)\] as const;", source, re.DOTALL)
    assert listed is not None, "adminPaths is no longer a literal list in src/environment.ts"
    return re.findall(r'"([^"]+)"', listed.group(1))


def _web_locales() -> list[str]:
    """The web app's locales (packages/peal-web/src/i18n/routing.ts), each
    serving the staff console under /<locale>/admin."""
    source = (REPOSITORY / "packages" / "peal-web" / "src" / "i18n" / "routing.ts").read_text()
    listed = re.search(r"locales: \[(.*?)\]", source, re.DOTALL)
    assert listed is not None, "locales is no longer a literal list in routing.ts"
    return re.findall(r'"([^"]+)"', listed.group(1))


def test_admin_paths_agree_across_pulumi_ansible_and_the_web_app(rendered: Path) -> None:
    """The admin paths are kept in three places: Pulumi's adminPaths (the
    edge's Access application), Ansible's peal_access_paths (cloudflared's
    check of its token) and the web app's locales (the pages under
    /<locale>/admin). A path or a locale in one and not the others leaves a
    layer missing, or a rule nothing at the edge stands for."""
    settings = _settings("peal-production")
    pulumi = _pulumi_admin_paths()
    locales = set(_web_locales())
    access = settings["peal_access_paths"]
    host = settings["peal_hostnames"]["app"]
    rules = _rules(rendered, "peal-production")

    def guarded(path: str) -> bool:
        return _guarded(rules[_match(rules, host, path)], settings["cloudflare_access_aud"]["admin"])

    # The edge covers every locale's console, and no locale the web app has not.
    at_edge = {path.removesuffix("/admin") for path in pulumi if re.fullmatch(r"[a-z]{2}(-[A-Za-z]+)?/admin", path)}
    assert at_edge == locales, (at_edge, locales)

    # cloudflared's rule for the pages names the same locales.
    in_tunnel = {
        locale
        for rule in access
        if rule["to"] == "web"
        for group in re.findall(r"\(\(([^()]+)\)/", rule["path"])
        for locale in group.split("|")
    }
    assert in_tunnel == locales, (in_tunnel, locales)

    # Each of Pulumi's paths, and what lies under it, needs the admin
    # application's token at cloudflared, in production as rendered, and so
    # does every locale's console.
    for path in [*pulumi, *(f"{locale}/admin" for locale in locales)]:
        for request in (f"/{path}", f"/{path}/users"):
            assert guarded(request), request

    # And each of Ansible's rules stands for one of Pulumi's paths at least.
    for rule in access:
        assert any(re.search(rule["path"], f"/{path}") for path in pulumi), rule["path"]


@pytest.mark.parametrize("environment", ENVIRONMENTS)
@pytest.mark.parametrize("surface", ["grafana", "ssh"])
@pytest.mark.parametrize("path", ["/", "/api/health", "/x/../"])
def test_team_hosts_need_access(rendered: Path, environment: str, surface: str, path: str) -> None:
    settings = _settings(environment)
    rules = _rules(rendered, environment)
    rule = rules[_match(rules, settings["peal_hostnames"][surface], path)]

    assert _guarded(rule, settings["cloudflare_access_aud"][surface]), rule


SANDBOX_OPEN = [
    "/api/channels/oauth/bluesky/client-metadata.json",
    "/api/channels/oauth/bluesky/jwks.json",
    "/api/auth/stripe/webhook",
    "/api/stripe/meter-errors",
    "/api/data-deletion/facebook",
    "/api/data-deletion/facebook/deauthorize",
    "/api/data-deletion/instagram",
    "/api/data-deletion/instagram/deauthorize",
    "/api/data-deletion/threads",
    "/api/data-deletion/threads/deauthorize",
    "/api/platform-events/meta/facebook",
    "/api/platform-events/meta/instagram",
]


@pytest.mark.parametrize("path", SANDBOX_OPEN)
def test_sandbox_lets_outside_services_call(rendered: Path, path: str) -> None:
    settings = _settings("peal-sandbox")
    rules = _rules(rendered, "peal-sandbox")
    rule = rules[_match(rules, settings["peal_hostnames"]["app"], path)]

    assert rule["service"] == f"http://127.0.0.1:{settings['peal_ports']['server']}", rule
    assert _audience(rule) == [], rule


def _pulumi_path(name: str) -> str:
    """A path of the Pulumi project (src/environment.ts) that a Bypass
    application of the sandbox's own lets through at the edge."""
    source = (INFRA.parent / "pulumi" / "src" / "environment.ts").read_text()
    found = re.search(rf'const {name} = "([^"]+)";', source)
    assert found is not None, f"{name} is no longer a literal in src/environment.ts"
    return f"/{found.group(1)}"


# The web app's error reports, at the path Pulumi's Bypass application
# opens at the edge, with and without a trailing slash.
SANDBOX_CLIENT_ERRORS = [_pulumi_path("clientErrorsPath") + suffix for suffix in ("", "/")]


@pytest.mark.parametrize("path", SANDBOX_CLIENT_ERRORS)
def test_sandbox_lets_the_web_apps_error_reports_through(rendered: Path, path: str) -> None:
    """Browsers send their error reports without cookies, so without
    Access's (packages/peal-web, src/errors/browser.ts): the path Pulumi's
    Bypass application opens at the edge reaches the server with no token
    here, and nothing under it or beside it does (SANDBOX_GUARDED)."""
    settings = _settings("peal-sandbox")
    rules = _rules(rendered, "peal-sandbox")
    rule = rules[_match(rules, settings["peal_hostnames"]["app"], path)]

    assert rule["service"] == f"http://127.0.0.1:{settings['peal_ports']['server']}", rule
    assert _audience(rule) == [], rule


# The pictures emails show (packages/peal-emails/src/assets), under the path
# Pulumi's Bypass application opens at the edge.
SANDBOX_EMAIL_ASSETS = [
    f"{_pulumi_path('emailAssetsPath')}/{picture.name}"
    for picture in sorted((INFRA.parent.parent / "peal-emails" / "src" / "assets").iterdir())
]


def test_sandbox_lets_the_emails_pictures_through(rendered: Path) -> None:
    """Mail services fetch them without signing in: each reaches the server
    with no token here, and nothing beside them does (SANDBOX_GUARDED)."""
    settings = _settings("peal-sandbox")
    rules = _rules(rendered, "peal-sandbox")

    assert SANDBOX_EMAIL_ASSETS
    for path in SANDBOX_EMAIL_ASSETS:
        rule = rules[_match(rules, settings["peal_hostnames"]["app"], path)]

        assert rule["service"] == f"http://127.0.0.1:{settings['peal_ports']['server']}", path
        assert _audience(rule) == [], path


SERVER = INFRA.parent.parent / "peal-server"
BUN = shutil.which("bun")


def _platform_addresses(public_url: str) -> list[dict[str, str]]:
    """Every address the platforms are given or read for a server at this
    origin, from the server's own command (peal-server:platform-addresses),
    which builds them from its routes."""
    assert BUN is not None
    printed = subprocess.run(
        [BUN, "scripts/platform-addresses.ts", "--json"],
        cwd=SERVER,
        env={**os.environ, "PUBLIC_URL": public_url, "NODE_ENV": "production"},
        check=True,
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
    ).stdout
    return [address for registration in json.loads(printed)["registrations"] for address in registration["addresses"]]


@pytest.mark.skipif(
    BUN is None or not (INFRA.parent.parent.parent / "node_modules").is_dir(),
    reason="Bun or the workspace's packages are not installed",
)
def test_sandbox_lets_through_every_address_the_platforms_call(rendered: Path) -> None:
    """A platform that gains a route its servers call must reach the
    sandbox, where its app is tried first: the list above is kept by hand,
    this one is the server's."""
    settings = _settings("peal-sandbox")
    host = settings["peal_hostnames"]["app"]
    rules = _rules(rendered, "peal-sandbox")
    addresses = _platform_addresses(f"https://{host}")
    called = [urlsplit(address["url"]).path for address in addresses if address["calledBy"] == "platform"]
    opened = [urlsplit(address["url"]).path for address in addresses if address["calledBy"] == "browser"]

    assert called
    assert set(called) <= set(SANDBOX_OPEN)
    for path in called:
        rule = rules[_match(rules, host, path)]
        assert rule["service"] == f"http://127.0.0.1:{settings['peal_ports']['server']}", path
        assert _audience(rule) == [], path
    # The pages members come back to stay behind Access, as they are.
    assert opened
    for path in opened:
        assert _guarded(rules[_match(rules, host, path)], settings["cloudflare_access_aud"]["sandbox"]), path


SANDBOX_GUARDED = [
    *[s for p in ADMIN_PATHS for s in _spellings(p)],
    "/",
    "/login",
    "/api/me",
    "/api/auth/sign-in/email",
    "/api/auth/stripe/webhook/../../admin/list-users",
    "/api/data-deletion/../auth/admin/list-users",
    "/api/data-deletion/requests/synthetic-code",
    "/api/data-deletion/facebook/deauthorize/../../../auth/admin/list-users",
    "/api/data-deletion/pinterest",
    "/api/data-deletion/facebook/other",
    "/api/platform-events/meta/threads",
    "/api/platform-events/meta/facebook/x",
    "/api/platform-events/meta/facebook/../../../auth/admin/list-users",
    "/api/platform-events",
    "/api/client-errors/x",
    "/api/client-errorsx",
    "/api/client-errors/../me",
    "/api/client-errors/..;/me",
    "/api/client-errors%2F..%2Fme",
    "/API/client-errors",
    "/api/client-errors%0a",
    "/api/email-assets",
    "/api/email-assets/",
    "/api/email-assets/mark.png/",
    "/api/email-assets/mark.png/x",
    "/api/email-assets/mark.png%0a",
    "/api/email-assets/mark.svg",
    "/api/email-assets/x/mark.png",
    "/api/email-assets/.png",
    "/api/email-assets/../me",
    "/api/email-assets/../admin/users.png/..",
    "/api/email-assets/..;/me",
    "/api/email-assets%2F..%2Fme",
    "/api/email-assets/..%2Fadmin%2Fx.png",
    "/api/email-assetsx/mark.png",
    "/API/email-assets/mark.png",
    "/.well-known/oauth-authorization-server",
]


@pytest.mark.parametrize("path", SANDBOX_GUARDED)
@pytest.mark.parametrize("surface", ["app", "site", "docs"])
def test_sandbox_needs_access_elsewhere(rendered: Path, surface: str, path: str) -> None:
    settings = _settings("peal-sandbox")
    rules = _rules(rendered, "peal-sandbox")
    rule = rules[_match(rules, settings["peal_hostnames"][surface], path)]

    assert _guarded(rule, settings["cloudflare_access_aud"]["sandbox"]), rule


def test_cloudflared_canonicalises_paths() -> None:
    """The rules above hold because cloudflared resolves a path before it
    matches it, since 2026.10.0 (VULN-141859); older releases match the path
    as sent, and /api/x/../auth/admin would skip the admin rule."""
    version = _settings("peal-production")["cloudflared_version"]

    assert tuple(int(part) for part in str(version).split(".")) >= (2026, 10, 0)


CLOUDFLARED = shutil.which("cloudflared")


@pytest.mark.skipif(CLOUDFLARED is None, reason="cloudflared is not installed")
@pytest.mark.parametrize("environment", ENVIRONMENTS)
def test_matching_agrees_with_cloudflared(rendered: Path, environment: str) -> None:
    """The matching above against cloudflared's own, where it is installed."""
    settings = _settings(environment)
    rules = _rules(rendered, environment)
    config = rendered / environment / "cloudflared.yml"
    requests = [
        (host, path)
        for host in [*settings["peal_hostnames"].values(), settings["peal_short_link_hostname"]]
        for path in [*SANDBOX_GUARDED, *SANDBOX_OPEN, *SANDBOX_CLIENT_ERRORS, *SANDBOX_EMAIL_ASSETS, SHORT_CODE, *SHORT_REFUSED]
    ]

    for host, path in requests:
        answer = subprocess.run(
            [CLOUDFLARED, "tunnel", "--config", str(config), "ingress", "rule", f"https://{host}{path}"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
        matched = re.search(r"Matched rule #(\d+)", answer)

        assert matched is not None, answer
        assert int(matched.group(1)) == _match(rules, host, path), (host, path)


# Short links: the edge rewrites /<code> to /api/l/<code> on the short-link
# domain (packages/peal-stacks/pulumi, src/link-domain.ts), and the tunnel
# serves that path alone, to the server. Nothing else on the host reaches
# the stack: not the admin, not the API, however its path is written.
SHORT_CODE = "/api/l/Ab3dE9z"

SHORT_REFUSED = [
    "/",
    "/Ab3dE9z",
    "/api/l/Ab3dE9",
    "/api/l/Ab3dE9zz",
    "/api/l/Ab3dE9z/",
    "/api/l/Ab3dE9z/x",
    "/api/l/Ab-dE9z",
    "/api/l/Ab3%2E9z",
    "/api/l/../admin/users",
    "/api/l/Ab3dE9z/../../admin/users",
    "/api/health",
    "/api/me",
    "/.well-known/oauth-authorization-server",
    *[s for p in ADMIN_PATHS for s in _spellings(p)],
]


def _short_host(environment: str) -> str:
    host = _settings(environment)["peal_short_link_hostname"]
    assert host
    return host


@pytest.mark.parametrize("environment", ENVIRONMENTS)
def test_short_links_reach_the_server(rendered: Path, environment: str) -> None:
    settings = _settings(environment)
    rules = _rules(rendered, environment)
    rule = rules[_match(rules, _short_host(environment), SHORT_CODE)]

    assert rule["service"] == f"http://127.0.0.1:{settings['peal_ports']['server']}", rule


def test_production_short_links_are_public(rendered: Path) -> None:
    rules = _rules(rendered, "peal-production")
    rule = rules[_match(rules, _short_host("peal-production"), SHORT_CODE)]

    assert _audience(rule) == [], rule


def test_sandbox_short_links_stay_behind_access(rendered: Path) -> None:
    settings = _settings("peal-sandbox")
    rules = _rules(rendered, "peal-sandbox")
    rule = rules[_match(rules, _short_host("peal-sandbox"), SHORT_CODE)]

    assert _guarded(rule, settings["cloudflare_access_aud"]["sandbox"]), rule


@pytest.mark.parametrize("environment", ENVIRONMENTS)
@pytest.mark.parametrize("path", SHORT_REFUSED)
def test_short_link_host_answers_nothing_else(rendered: Path, environment: str, path: str) -> None:
    rules = _rules(rendered, environment)
    rule = rules[_match(rules, _short_host(environment), path)]

    assert rule["service"] == "http_status:404", (path, rule)


def test_the_sandbox_short_link_host_is_the_pulumi_stacks() -> None:
    """The sandbox's Pulumi stack makes the record and the Access
    destination of the host name the tunnel routes."""
    stack = yaml.safe_load((INFRA.parent / "pulumi" / "environment" / "Pulumi.sandbox.yaml").read_text())

    assert stack["config"]["peal:shortLinkHost"] == _short_host("peal-sandbox")
