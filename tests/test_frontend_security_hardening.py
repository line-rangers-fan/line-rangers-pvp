from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
INDEX = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
APP = (ROOT / "docs" / "assets" / "app.js").read_text(encoding="utf-8")
COMMUNITY = (ROOT / "docs" / "assets" / "community-entry.js").read_text(encoding="utf-8")
BOARD_HTML = (ROOT / "docs" / "boards" / "index.html").read_text(encoding="utf-8")
BOARD_APP = (ROOT / "docs" / "boards" / "assets" / "app.js").read_text(encoding="utf-8")


def test_static_shell_reduces_browser_exfiltration_surface():
    assert '<meta name="referrer" content="no-referrer">' in INDEX
    assert "form-action 'none';" in INDEX
    assert "frame-src 'none';" in INDEX
    assert "'unsafe-inline'" not in INDEX
    assert "'unsafe-eval'" not in INDEX
    assert "'unsafe-inline'" not in BOARD_HTML
    assert "'unsafe-eval'" not in BOARD_HTML


def test_ranking_fast_path_remains_owned_by_app_js():
    assert 'const DATA_PATH = "./data/character_usage.json";' in APP
    assert "fetchJsonWithLimits" in APP
    assert "REQUEST_TIMEOUT_MS" in APP
    assert "performance-boost.js" not in INDEX
    assert "MutationObserver" not in COMMUNITY


def test_community_rendering_keeps_dom_injection_and_remote_images_bounded():
    for source in (COMMUNITY, BOARD_APP):
        assert "innerHTML" not in source
        assert "insertAdjacentHTML" not in source
        assert "eval(" not in source
    assert "COMMUNITY_BOARD_ENTRY_CONFIG" in COMMUNITY
    assert "maxBytes:" in COMMUNITY
    assert "timeoutMs:" in COMMUNITY
