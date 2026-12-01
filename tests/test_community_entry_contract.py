import hashlib
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
INDEX = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
ENTRY_JS = (ROOT / "docs" / "assets" / "community-entry.js").read_text(encoding="utf-8")
ENTRY_CSS = (ROOT / "docs" / "assets" / "community-entry.css").read_text(encoding="utf-8")
BOARD_HTML = (ROOT / "docs" / "boards" / "index.html").read_text(encoding="utf-8")


def test_original_ranking_shell_is_published_without_maintenance_mode():
    assert '<body class="maintenance-mode">' not in INDEX
    assert 'class="maintenance-screen"' not in INDEX
    assert '<meta name="robots" content="index, follow">' in INDEX
    assert '<title>LINEレンジャー レジェンド帯キャラ集計</title>' in INDEX
    assert 'id="ranking-section"' in INDEX


def test_entry_is_single_isolated_slot_and_safe_csp():
    assert INDEX.count('id="community-board-entry-slot"') == 1
    assert "iframe" not in INDEX.lower()
    assert 'id="board-root"' in BOARD_HTML


def test_community_entry_is_above_update_summary_and_ranking():
    entry_position = INDEX.index('id="community-board-entry-slot"')
    status_position = INDEX.index('id="status-message"')
    summary_position = INDEX.index('id="summary"')
    ranking_position = INDEX.index('id="ranking-section"')
    assert entry_position < status_position < summary_position < ranking_position


def test_asset_cache_hashes_match_docs_index():
    entry_bytes = (ROOT / "docs" / "assets" / "community-entry.js").read_bytes()
    entry_blob = hashlib.sha1(f"blob {len(entry_bytes)}\0".encode() + entry_bytes).hexdigest()[:12]
    assert f"community-entry.js?v={entry_blob}" in INDEX

    css_bytes = (ROOT / "docs" / "assets" / "community-entry.css").read_bytes()
    css_blob = hashlib.sha1(f"blob {len(css_bytes)}\0".encode() + css_bytes).hexdigest()[:12]
    assert f"community-entry.css?v={css_blob}" in INDEX


def test_entry_uses_safe_dom_creation_and_in_repo_data():
    assert "innerHTML" not in ENTRY_JS
    assert "insertAdjacentHTML" not in ENTRY_JS
    assert 'allowedImageHost: "rangers.lerico.net"' in ENTRY_JS
    assert "./data/community_characters.json" in ENTRY_JS
    assert "./data/community_config.json" in ENTRY_JS
    assert "COMMUNITY_VIEWER_TOKEN_PATTERN" in ENTRY_JS
    assert 'headers["X-LR-Viewer"] = v' in ENTRY_JS


def test_entry_supports_all_four_languages():
    for lang in ("ja", "en", "zh", "th"):
        assert f'data-language="{lang}"' in INDEX
        assert f"{lang}:" in ENTRY_JS or f'"{lang}"' in ENTRY_JS
