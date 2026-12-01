from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def test_community_workflows_do_not_depend_on_missing_copy_repo():
    for rel in (
        ".github/workflows/update-character-usage.yml",
        ".github/workflows/deploy-github-pages.yml",
        ".github/workflows/sync-production-pvp.yml",
        ".github/workflows/deploy-original-community-production.yml",
        ".github/workflows/watch-character-usage.yml",
    ):
        text = read(rel)
        assert "nyu1791-collab/copy-LINE-" not in text, rel


def test_updater_and_pages_validate_in_repo_community_data():
    usage = read(".github/workflows/update-character-usage.yml")
    pages = read(".github/workflows/deploy-github-pages.yml")
    sync = read(".github/workflows/sync-production-pvp.yml")
    assert "python scripts/update_community_characters.py" in usage
    assert "python scripts/update_community_characters.py" in sync
    assert "docs/boards/index.html" in pages
    assert "docs/data/community_characters.json" in pages
    assert "node --test community/tests/*.test.mjs" in pages


def test_pages_verification_requires_all_four_public_languages():
    workflow = read(".github/workflows/deploy-github-pages.yml")
    for language in ("ja", "en", "zh", "th"):
        assert f'grep -q \'data-language="{language}"\' /tmp/index.html' in workflow


def test_retryable_incident_requires_independent_repeat_before_escalation():
    workflow = read(".github/workflows/guard-collection-incidents.yml")
    assert "repeatedTransientFailure" in workflow
    assert "run.id === current.id" in workflow
    assert "currentCreatedAt - previousCreatedAt <= 2 * 60 * 60 * 1000" in workflow
    assert "previousFailedSteps.includes(name)" in workflow
    assert "waiting for the next scheduled collection before escalating" in workflow


def test_truth_and_production_resource_guards_remain_strict():
    collector = read(".github/workflows/update-character-usage.yml")
    validator = read("scripts/validate_public_comparisons.py")
    assert ".target_players == 200 and .sampled_players == 200 and .complete_target == true" in collector
    assert 'value.get("reason") == "source_stale"' in validator
