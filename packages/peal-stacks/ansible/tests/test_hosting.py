"""Where each server is hosted (hosting_provider and hosting_location in
each group's settings): production's provider and city, and placeholders
for the others until the owner chooses, which the preflight refuses. The
uptime monitor is the Uptime stack's (packages/peal-stacks/uptime)."""

from __future__ import annotations

import re
import pytest

from conftest import role_file, settings, task

GROUPS = ["production", "sandbox"]
NAMES = ["hosting_provider", "hosting_location"]


def _preflight_names(group: str) -> list[str]:
    """The settings the preflight searches for placeholders on a server of
    the group: the role's own list, unless the group names another."""
    return settings(group).get("peal_preflight_names", role_file("peal_preflight", "defaults")["peal_preflight_names"])


def _placeholder() -> re.Pattern[str]:
    found = task("peal_preflight", "Refuse an inventory that still holds placeholders")
    return re.compile(found["vars"]["peal_preflight_pattern"])


@pytest.mark.parametrize("group", GROUPS)
@pytest.mark.parametrize("name", NAMES)
def test_each_server_says_where_it_is_hosted(group: str, name: str) -> None:
    value = settings(group)[name]

    assert isinstance(value, str)
    assert value.strip()


@pytest.mark.parametrize("group", GROUPS)
@pytest.mark.parametrize("name", NAMES)
def test_the_preflight_reads_where_each_server_is_hosted(group: str, name: str) -> None:
    """Until a group names a provider and a city, its settings hold
    placeholders, and no playbook runs on its server."""
    assert name in _preflight_names(group)


@pytest.mark.parametrize("value", ["REPLACE-WITH-THE-PROVIDER-OF-PRODUCTION", "REPLACE-WITH-THE-CITY-OF-THE-SANDBOX"])
def test_the_preflight_refuses_a_hosting_placeholder(value: str) -> None:
    assert _placeholder().search(value)


@pytest.mark.parametrize("value", ["a-provider", "paris", "stockholm"])
def test_the_preflight_takes_a_provider_and_a_city(value: str) -> None:
    assert not _placeholder().search(value)


def test_production_is_hosted_at_its_provider_in_paris() -> None:
    production = settings("production")

    assert (production["hosting_provider"], production["hosting_location"]) == ("scaleway", "paris")


@pytest.mark.parametrize("name", NAMES)
def test_the_preflight_takes_where_production_is_hosted(name: str) -> None:
    assert not _placeholder().search(settings("production")[name])


@pytest.mark.parametrize("group", ["sandbox"])
@pytest.mark.parametrize("name", NAMES)
def test_the_others_wait_for_the_owner_s_choice(group: str, name: str) -> None:
    assert _placeholder().search(settings(group)[name])
