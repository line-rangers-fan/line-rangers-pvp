import hashlib
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class AssetParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.inline_scripts = 0
        self.inline_styles = 0

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "script" and not values.get("src"):
            self.inline_scripts += 1
        if tag == "style":
            self.inline_styles += 1


def test_frontend_assets_keep_strict_csp_and_required_controls():
    index = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    parser = AssetParser()
    parser.feed(index)

    assert "script-src 'self';" in index
    assert "style-src 'self';" in index
    assert "'unsafe-inline'" not in index
    # frame-ancestors is ignored when CSP is delivered through a meta element
    # and causes a browser console error. Framing policy belongs in HTTP headers.
    assert "frame-ancestors" not in index
    assert parser.inline_scripts == 0
    assert parser.inline_styles == 0
    for element_id in (
        "summary-freshness",
        "summary-health",
        "ranking-section",
        "ranking-body",
        "rank-period-selector",
        "rank-period-trigger",
        "rank-period-options",
        "equipment-dialog",
        "source-status-notice",
    ):
        assert f'id="{element_id}"' in index
    assert 'id="source-status-notice"' in index
    notice = index.split('id="source-status-notice"', 1)[1].split(">", 1)[0]
    assert "hidden" in notice


def test_character_tap_notice_mentions_character_info_and_deduplicates_source_warning():
    index = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")

    assert 'class="ranking-tap-new" aria-label="NEW">NEW</span>' in index
    assert 'id="ranking-tap-hint-text">キャラクターをタップすると、装備ランキングとキャラ情報が見れます。' in index
    assert 'ja: "キャラクターをタップすると、装備ランキングとキャラ情報が見れます。"' in app
    assert 'en: "Tap a character to view its equipment ranking and character information."' in app
    assert 'sourceStaleBadge: "取得元更新待ち"' in app
    assert 'sourceStaleBadge: "Source update pending"' in app
    assert 'tapHint.insertAdjacentElement("afterend", banner);' in app
    assert 'const hintText = document.querySelector("#ranking-tap-hint-text");' in app
    assert 'hintText.textContent = TAP_HINT[state.language] || TAP_HINT.en;' in app
    assert 'hint.textContent = TAP_HINT[state.language] || TAP_HINT.en;' not in app
    assert 'level === "sourceStale" ? "sourceStaleBadge"' in app
    assert ".ranking-tap-new {" in style
    assert "max-width: 48rem;" in style


def test_history_and_equipment_change_contract_is_present():
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")

    assert 'const HISTORY_PATH = "./data/character_usage_history.json"' in app
    assert "function validateHistory(" in app
    assert "HISTORY_MAX_SNAPSHOTS" in app
    assert "History snapshots are not in chronological order." in app
    assert "const RANK_CHANGE_PERIODS" in app
    assert "function renderRankPeriodChanges(" in app
    assert "alwaysShow: true" in app
    assert "selectedRankPeriod" in app
    assert 'selectedRankPeriod: "day"' in app
    assert "setupRankPeriodSelector" in app
    assert "rankHour" in app
    assert "rankComparison" in app
    assert 'rankDay: "前日締め"' in app
    assert 'rankWeek: "先週締め"' in app
    assert 'rankMonth: "先月締め"' in app
    assert "CALENDAR_CLOSE_REFERENCE_MODE" in app
    assert "method8:" in app
    assert 'id="method-8"' in (ROOT / "docs/index.html").read_text(encoding="utf-8")
    assert 'data-rank-period="hour"' in (ROOT / "docs/index.html").read_text(encoding="utf-8")
    assert 'metric: "occurrence"' in app
    assert 'rankHistoryPending' in app
    assert 'rankSourcePending' in app
    assert 'sourceStale:' in app
    assert "if (!isComparable)" in app
    assert 'movement = st("rankHistoryPending")' in app
    assert 'movement = st("rankComparisonInvalid")' in app
    assert 'movement = "±0"' in app
    stale_messages = [line for line in app.splitlines() if "sourceStale:" in line]
    assert stale_messages and all("±0" not in line for line in stale_messages)
    assert 'rank-period-source-pending' not in app
    assert "fetchJsonWithLimits" in app
    assert "REQUEST_TIMEOUT_MS" in app
    # The browser must use the same bounded collection window as the
    # collector, freshness gate, and watchdog.
    assert "const MAX_COLLECTION_DURATION_SECONDS = 15 * 60;" in app
    assert "const PUBLIC_TARGET_PLAYER_COUNT = 200;" in app
    assert "target !== PUBLIC_TARGET_PLAYER_COUNT" in app
    assert "equipmentFillRate <= 0" in app
    assert "Object.values(equipmentTypeTotals).some((count) => count === 0)" in app
    assert "isTrustedCharacterImage" in app
    assert "isTrustedCachedCharacterImage" in app
    assert "validateEquipmentRankings" in app
    assert "includePeriodLabel: false" in app
    assert "renderRankPeriodChanges(rank, item.change" in app
    assert ".rank-period-changes" in style
    assert ".rank-period-selector" in style
    assert ".rank-period-trigger" in style
    assert ".rank-period-options" in style
    assert ".ranking-section {\n  overflow: visible;" in style
    assert ".equipment-rank-cell .rank-period-changes" in style
    assert ".rank-period-pending" in style


def test_summary_cards_keep_only_updated_card_and_key_metrics():
    index = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")

    assert index.count('class="summary-card') == 1
    assert 'class="summary-card summary-updated-card"' in index
    assert 'class="summary-key-metrics"' in index
    assert 'id="summary-league"' in index
    assert 'id="summary-slots"' in index
    assert 'id="summary-players"' not in index
    assert 'id="summary-characters"' not in index
    assert 'id="summary-players"' not in app
    assert 'id="summary-characters"' not in app


def test_character_thumbnail_frames_do_not_use_intrinsic_grid_row_height():
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")
    frame = style.split(".character-image-frame {", 1)[1].split("}", 1)[0]
    image = style.split(".character-image-frame > img {", 1)[1].split("}", 1)[0]
    # Auto grid rows enlarged portrait images beyond their fixed thumbnail.
    # A fixed-height flex frame resolves the child's percentage height to the
    # frame, in both the character table and the equipment dialog.
    assert "display: inline-flex;" in frame
    assert "align-items: center;" in frame
    assert "justify-content: center;" in frame
    for declaration in (
        "min-width: 0;", "min-height: 0;", "width: 100%;", "height: 100%;",
        "object-fit: contain;",
    ):
        assert declaration in image


def test_reviewed_new_character_fallback_is_bounded_and_present():
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")
    image_paths = (
        ROOT / "docs/assets/characters/crab-sally-hyper-fallback.jpg",
        ROOT / "docs/assets/characters/crab-sally-ultimate-fallback.jpg",
    )

    assert '"u1630h-sally"' in app
    assert '"u1631e-sally"' in app
    assert "かに座 サリー（超進化）" in app
    assert "かに座 サリー（究極進化）" in app
    assert "crab-sally-hyper-fallback.jpg" in app
    assert "crab-sally-ultimate-fallback.jpg" in app
    assert "The canonical image" in app
    assert 'img[data-fallback="true"]' in style
    assert "clip-path: circle(44%);" in style
    assert not (ROOT / "docs/assets/characters/crab-sally-promo-fallback.png").exists()
    for image_path in image_paths:
        assert image_path.is_file()
        assert image_path.stat().st_size < 2 * 1024 * 1024
        assert image_path.read_bytes()[:3] == b"\xff\xd8\xff"


def test_workflows_pin_external_actions_and_fail_shell_scripts_safely():
    workflows = (ROOT / ".github/workflows")
    update = (workflows / "update-character-usage.yml").read_text(encoding="utf-8")
    pages = (workflows / "deploy-github-pages.yml").read_text(encoding="utf-8")
    watcher = (workflows / "watch-character-usage.yml").read_text(encoding="utf-8")
    tests = (workflows / "test-comparison-guards.yml").read_text(encoding="utf-8")
    cloudflare = (workflows / "deploy-cloudflare-watchdog.yml").read_text(
        encoding="utf-8"
    )

    for content in (update, pages, watcher, tests, cloudflare):
        assert "uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" in content
        assert "uses: actions/checkout@v4" not in content
    for content in (update, watcher, tests):
        assert "uses: actions/setup-python@5fda3b95a4ea91299a34e894583c3862153e4b97" in content
    assert "uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a" in update
    assert "uses: actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9" in pages
    assert "uses: actions/deploy-pages@cd2ce8fcbc39b97be8ca5fce6e763baed58fa128" in pages
    assert "uses: actions/github-script@f28e40c7f34bde8b3046d885e986cb6290c5673b" in watcher
    assert "uses: cloudflare/wrangler-action@9acf94ace14e7dc412b076f2c5c20b8ce93c79cd" in cloudflare
    assert "set -euo pipefail" in update
    assert "set -euo pipefail" in pages
    assert "set -euo pipefail" in cloudflare


def test_queued_collection_checks_out_latest_main():
    update = (ROOT / ".github/workflows/update-character-usage.yml").read_text(encoding="utf-8")
    checkout = update.split("- name: Check out repository", 1)[1].split("- name: Set up Python", 1)[0]
    assert "with:" in checkout
    assert "ref: main" in checkout
    assert "cancel-in-progress: false" in update
    assert "git stash push --include-untracked" in update
    assert "git fetch --prune origin main" in update
    assert "git rebase origin/main" in update
    assert "python scripts/cache_character_images.py" in update
    assert "docs/assets/characters" in update
    cache_script = (ROOT / "scripts/cache_character_images.py").read_text(
        encoding="utf-8"
    )
    assert "import scrape_character_usage as collector" in cache_script


def test_static_rank_period_matches_the_javascript_default():
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    page = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    pages_workflow = (
        ROOT / ".github/workflows/deploy-github-pages.yml"
    ).read_text(encoding="utf-8")
    partial_compat = (ROOT / "docs/assets/partial-validation-compat.js").read_text(
        encoding="utf-8"
    )

    assert 'selectedRankPeriod: "day"' in app
    assert '<span id="rank-period-current">前日締め</span>' in page
    app_bytes = (ROOT / "docs/assets/app.js").read_bytes()
    app_blob = hashlib.sha1(
        f"blob {len(app_bytes)}\0".encode() + app_bytes
    ).hexdigest()[:12]
    assert f'<script src="./assets/app.js?v={app_blob}" defer></script>' in page
    style_bytes = (ROOT / "docs/assets/style.css").read_bytes()
    style_blob = hashlib.sha1(
        f"blob {len(style_bytes)}\0".encode() + style_bytes
    ).hexdigest()[:12]
    assert f'<link rel="stylesheet" href="./assets/style.css?v={style_blob}">' in page
    assert 'sha = os.environ["GITHUB_SHA"]' in pages_workflow
    assert "git hash-object docs/assets/community-entry.js" in pages_workflow
    assert "community-entry.js?v=20260918-viewer-1" not in pages_workflow
    assert "source_sha: ${{ steps.snapshot.outputs.source_sha }}" in pages_workflow
    assert "EXPECTED_SOURCE_SHA: ${{ needs.build.outputs.source_sha }}" in pages_workflow
    assert "Pages verification superseded by newer canonical PvP data" in pages_workflow
    assert "path: ./pages-dist" in pages_workflow
    assert 'data.publication_mode === "partial_after_stale"' in app
    assert "PARTIAL_FALLBACK_AFTER_MINUTES = 180" in app
    assert "data.sampled_players === 199" in partial_compat
    assert "Number(detailFailures) !== 0" in partial_compat
    assert "Number(invalidRecords) > 1" in partial_compat


def test_public_language_switcher_supports_japanese_english_chinese_and_thai():
    index = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    community = (ROOT / "docs/assets/community-entry.js").read_text(encoding="utf-8")

    for supported in ("ja", "en", "zh", "th"):
        assert index.count(f'data-language="{supported}"') == 1
    for unsupported in ("id", "vi", "ko"):
        assert f'data-language="{unsupported}"' not in index
    assert 'const LANGUAGES = ["ja", "en", "zh", "th"];' in app
    for supported_prefix in ("ja", "zh", "th"):
        assert f'if (browser.startsWith("{supported_prefix}")) return "{supported_prefix}";' in app
    for unsupported_prefix in ("id", "vi", "ko"):
        assert f'if (browser.startsWith("{unsupported_prefix}"))' not in app
    assert 'const COMMUNITY_ENTRY_LANGUAGES = Object.freeze(["ja", "en", "zh", "th"]);' in community
    for supported in ("zh", "th"):
        assert f"  {supported}: {{" in community
    for unsupported in ("id", "vi", "ko"):
        assert f"  {unsupported}: {{" not in community


def test_english_mode_updates_metadata_accessibility_and_board_navigation():
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    community = (ROOT / "docs/assets/community-entry.js").read_text(encoding="utf-8")

    assert 'summaryAria: "Statistics summary"' in app
    assert 'rankPeriodSelectorAria: "Character count comparison baseline"' in app
    assert 'rankPeriodOptionsAria: "Choose a comparison time"' in app
    assert "metaDescription.setAttribute(\"content\", tr.description)" in app
    assert 'periodSelector.setAttribute("aria-label", tr.rankPeriodSelectorAria)' in app
    assert 'periodOptions.setAttribute("aria-label", tr.rankPeriodOptionsAria)' in app
    assert 'document.documentElement.lang = state.language;' in app

    assert 'qs.set("lang", communityEntryLanguage);' in community
    assert 'btn.getAttribute("data-language")' in community
    assert "if (lastRenderedState) renderEntryWidget(lastRenderedState);" in community
    assert "COMMUNITY_ENTRY_COPY[communityEntryLanguage] || COMMUNITY_ENTRY_COPY.ja" in community


def test_mobile_heading_wraps_inside_the_viewport():
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")
    assert """  h1 {
    font-size: clamp(1.9rem, 8.6vw, 2.35rem);
    overflow-wrap: anywhere;
    word-break: normal;
    text-wrap: pretty;
  }""" in style


def test_character_modal_shows_horizontal_skill_cards_icons_effects_and_blue_handbook_link():
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")

    assert 'skillInfo: "スキル情報"' in app
    assert 'skillEffects: "スキル効果"' in app
    assert 'function rangerDetailUrl(character)' in app
    assert 'function isTrustedSkillIconUrl(value)' in app
    assert 'function createSkillIcon(skill)' in app
    assert 'function rangerSourceLanguage(language = rangerInfoLanguage())' in app
    assert 'return language === "th" ? "en" : language;' in app
    assert 'return `https://rangers.lerico.net/${language}/ranger/${encodeURIComponent(unitCode)}`;' in app
    assert 'LANGUAGES.includes(state.language) ? state.language : "en"' in app
    assert 'url.pathname.startsWith("/res/skill_icon/")' in app
    assert 'RANGER_INFO_WORKER_URL' in app
    assert 'function loadRangerInfo(character, { finalAttempt = false } = {})' in app
    assert 'RANGER_INFO_RETRY_COOLDOWN_MS = 15_000' in app
    assert 'RANGER_INFO_SCHEMA_VERSION = "4"' in app
    assert 'rangerInfoDeferredRetry: new Set()' in app
    assert 'rangerInfoFailed: new Map()' in app
    assert 'function rangerInfoLanguage()' in app
    assert 'function rangerInfoCacheKey(unitCode, language = rangerInfoLanguage())' in app
    assert 'lang: language' in app
    assert 'payload.language !== language' in app
    ranger_loader = app.split("function rangerInfoRetryableStatus", 1)[1].split("function renderCharacterSkillSummary", 1)[0]
    assert 'cache: "no-store"' not in ranger_loader
    assert 'const RANGER_INFO_TIMEOUT_MS = 12_000;' in app
    assert 'const RANGER_INFO_RETRY_DELAYS_MS = [0, 700];' in app
    assert 'const RANGER_INFO_DEFERRED_RETRY_MS = 4_000;' in app
    assert 'function fetchRangerInfoPayload(endpoint, unitCode, language)' in app
    assert 'rangerInfoRetryableStatus(response.status)' in app
    assert 'if (!finalAttempt && rangerInfoRetryableError(error)) {' in app
    assert 'state.rangerInfoDeferredRetry.add(cacheKey)' in app
    assert 'void loadRangerInfo(character, { finalAttempt: true });' in app
    assert 'state.rangerInfoFailed.set(cacheKey, Date.now())' in app
    assert 'item.dataset.hasEffects = String(skill.effects.length > 0)' in app
    assert 'renderCharacterSkillSummary(character)' in app
    assert 'equipment-character-name' in app
    assert 'equipment-skill-header' in app
    assert 'equipment-skill-image' in app
    assert 'equipment-skill-description' in app
    assert 'equipment-skill-effects' in app
    assert 'skill.effects.forEach' in app
    assert 'description.textContent = et("dialogDescription")' not in app
    assert 'et("characterPlayers") +' not in app
    assert '.equipment-character-name' in style
    assert 'color: #2f74b5;' in style
    assert 'a.equipment-character-name:visited' in style
    assert '.equipment-skill-list {' in style
    assert 'grid-template-columns: repeat(2, minmax(0, 1fr));' in style
    assert '.equipment-skill-item {' in style
    assert '.equipment-skill-header {' in style
    assert 'display: flex;' in style
    assert 'width: 2.25rem;' in style
    assert 'height: 2.25rem;' in style
    assert 'flex: 0 0 2.25rem;' in style
    assert '.equipment-skill-image' in style
    assert '.equipment-skill-effects {' in style
    assert 'margin-top: 0.85rem;' in style
    mobile = style.split('@media (max-width: 600px) {', 1)[1]
    assert '.equipment-summary {' in mobile
    assert 'display: grid;' in mobile
    assert 'grid-template-columns: 3.2rem minmax(0, 1fr);' in mobile
    assert '.equipment-character-details {' in mobile
    assert 'display: contents;' in mobile
    assert '.equipment-skill-title {' in mobile
    assert 'grid-column: 1 / -1;' in mobile
    assert '.equipment-skill-list {' in mobile
    assert 'grid-column: 1 / -1;' in mobile
    assert 'grid-template-columns: none;' in mobile
    assert 'grid-auto-flow: column;' in mobile
    assert 'grid-auto-columns: minmax(15.5rem, 92%);' in mobile
    assert 'overflow-x: auto;' in mobile
    assert 'scroll-snap-type: x mandatory;' in mobile
    assert 'scroll-snap-align: start;' in mobile
    assert '.equipment-skill-header {' in mobile
    assert 'width: 2rem;' in mobile
    assert 'height: 2rem;' in mobile
    assert 'flex-basis: 2rem;' in mobile


def test_delay_banner_matches_thresholds_and_uses_a_warning_color():
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    css = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")
    compat = (ROOT / "docs/assets/partial-validation-compat.js").read_text(encoding="utf-8")

    assert "const DELAYED_AFTER_MS = 2 * 60 * 60 * 1000;" in app
    assert "const STALE_AFTER_MS = 4 * 60 * 60 * 1000;" in app
    assert 'delayed: "更新が2時間以上遅れています。' in app
    assert 'stale: "更新が4時間以上遅れています。前回の正常データを表示中です。"' in app
    assert "The update is over two hours late." in app
    assert "Over four hours late." in app
    assert "message message-error data-warning" not in app
    assert 'banner.className = "message message-warning data-warning";' in app
    stale_css = css.split(".freshness-stale", 1)[1].split("}", 1)[0]
    assert "var(--warning)" in stale_css
    assert "var(--danger)" not in stale_css
    assert 'level === "stale"' in compat
    assert "showPartial" in compat


def test_saturday_pvp_reset_notice_is_fully_removed():
    index = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    app = (ROOT / "docs/assets/app.js").read_text(encoding="utf-8")
    style = (ROOT / "docs/assets/style.css").read_text(encoding="utf-8")

    assert "sunday-notice" not in index
    assert "weekly-notice" not in index
    assert "WEEKLY_NOTICE" not in app
    assert "updateWeeklyNotice" not in app
    assert "土曜のPVPランキング初期化直後は" not in app
    assert ".weekly-notice" not in style
