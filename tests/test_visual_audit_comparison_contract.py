from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_production_visual_audit_uses_current_health_for_comparison_badges():
    workflow = (ROOT / ".github/workflows/production-visual-audit.yml").read_text(encoding="utf-8")
    helper = (ROOT / "scripts/visual-audit-comparisons.mjs").read_text(encoding="utf-8")

    assert "character_usage.json" in workflow
    assert "boards/" in workflow
    assert "community-board-entry-card" in workflow
    assert "boards/?lang=ja" in workflow
    assert "scrollWidth > window.innerWidth + 2" in workflow
    assert "export function assertComparisonBadgeState" in helper
    assert "export const VISUAL_AUDIT_PERIODS" in helper
