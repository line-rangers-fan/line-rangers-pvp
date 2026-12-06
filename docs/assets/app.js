// File: docs/assets/app.js
"use strict";

const DATA_PATH = "./data/character_usage.json";
const HISTORY_PATH = "./data/character_usage_history.json";
const DATA_RETRY_DELAYS_MS = [0, 500, 1500];
const REQUEST_TIMEOUT_MS = 12_000;
const CHARACTER_IMAGE_TIMEOUT_MS = 6_000;
const RANGER_INFO_TIMEOUT_MS = 12_000;
const MAX_RANGER_INFO_JSON_BYTES = 256 * 1024;
const RANGER_INFO_RETRY_DELAYS_MS = [0, 700];
const RANGER_INFO_DEFERRED_RETRY_MS = 4_000;
const RANGER_INFO_RETRY_COOLDOWN_MS = 15_000;
const RANGER_INFO_SCHEMA_VERSION = "4";
const RANGER_INFO_WORKER_URL = "https://line-rangers-pvp-community-v2.n-yu1791.workers.dev/api/ranger-info";
const EQUIPMENT_EFFECTS_PATH = "./data/equipment_effects.json";
const MAX_EQUIP_EFFECTS_JSON_BYTES = 2 * 1024 * 1024;
const EQUIP_INFO_WORKER_URL = "https://line-rangers-pvp-community-v2.n-yu1791.workers.dev/api/equip-info";
const MAX_JSON_TEXT_CHARACTERS = 4 * 1024 * 1024;
// Equipment rankings across 96 snapshots exceed the latest-data budget.
const MAX_HISTORY_JSON_BYTES = 16 * 1024 * 1024;
// Match the collector, freshness gate, and watchdog. A result that exceeded
// this bound was never a valid complete snapshot, so the browser must reject
// it too instead of showing it as current.
const MAX_COLLECTION_DURATION_SECONDS = 15 * 60;
const PUBLIC_TARGET_PLAYER_COUNT = 200;
const PARTIAL_FALLBACK_AFTER_MINUTES = 180;
const AUTO_REFRESH_MS = 10 * 60 * 1000;
// Collection normally completes about hourly. GitHub Actions can queue a run
// and the source can briefly throttle detail requests, so a healthy previous
// full sample is kept quiet for two hours. Recovery still starts much earlier
// in the watchdog; these limits only control what visitors are shown.
const DELAYED_AFTER_MS = 2 * 60 * 60 * 1000;
const STALE_AFTER_MS = 4 * 60 * 60 * 1000;
// The collector retains recent hourly references plus one verified JST close
// per day. Keep the browser-side validation aligned with that bounded format.
const HISTORY_MAX_SNAPSHOTS = 96;
const RANK_CHANGE_PERIODS = [
  ["hour", "rankHour"],
  ["day", "rankDay"],
  ["week", "rankWeek"],
  ["month", "rankMonth"],
];
const CALENDAR_CLOSE_REFERENCE_MODE = "jst_calendar_close_v1";
const CALENDAR_CLOSE_PERIODS = new Set(["day", "week", "month"]);
const TRUSTED_ASSET_ORIGIN = "https://rangers.lerico.net";
const SAFE_ASSET_CODE = /^[A-Za-z0-9_-]+$/;
const SAFE_LOCAL_CHARACTER_IMAGE = /^\.\/assets\/characters\/[A-Za-z0-9_-]+\.(?:png|jpe?g)$/;
const SAFE_CHARACTER_IMAGE_VERSION = /^[a-f0-9]{12}$/;

// The source normally publishes a predictable thumbnail URL, including for
// newly added units, so no code change is needed once that asset exists. These
// reviewed local fallbacks cover the short interval where a unit is already in
// PvP data but its source metadata/image still returns 404. The canonical image
// is always attempted first and therefore replaces the fallback automatically.
const CHARACTER_IMAGE_FALLBACKS = Object.freeze({
  "u1630h-sally": Object.freeze({
    name: "かに座 サリー（超進化）",
    image: "./assets/characters/crab-sally-hyper-fallback.jpg",
  }),
  "u1631e-sally": Object.freeze({
    name: "かに座 サリー（究極進化）",
    image: "./assets/characters/crab-sally-ultimate-fallback.jpg",
  }),
});

const LANGUAGES = ["ja", "en", "zh", "th"];

// Browser time zone is preferred; these language zones are safe fallbacks.
const TIMEZONES = {
  ja: "Asia/Tokyo",
  en: "America/New_York",
  zh: "Asia/Taipei",
  th: "Asia/Bangkok",
  id: "Asia/Jakarta",
  vi: "Asia/Ho_Chi_Minh",
  ko: "Asia/Seoul",
};

// 「◯位の画像」の文言は言語ごとに語順が違うため関数で管理
const RANK_IMAGE_LABEL = {
  ja: (rank) => `${rank}位のキャラクター画像`,
  en: (rank) => `Rank ${rank} character image`,
  zh: (rank) => `第${rank}名角色圖片`,
  th: (rank) => `รูปตัวละครอันดับที่ ${rank}`,
  id: (rank) => `Gambar karakter peringkat ${rank}`,
  vi: (rank) => `Hình ảnh nhân vật hạng ${rank}`,
  ko: (rank) => `${rank}위 캐릭터 이미지`,
};

const CHARACTER_IMAGE_PENDING = {
  ja: "画像\n準備中",
  en: "Image\npending",
  zh: "圖片\n準備中",
  th: "รอรูปภาพ",
  id: "Gambar\nbelum ada",
  vi: "Chờ ảnh",
  ko: "이미지\n준비 중",
};

// 件数表示も言語ごとに単位付きの完全な文を関数で組み立てる
const RESULT_COUNT_LABEL = {
  ja: (n) => `${n}件`,
  en: (n) => `${n} characters`,
  zh: (n) => `${n}項`,
  th: (n) => `${n} รายการ`,
  id: (n) => `${n} karakter`,
  vi: (n) => `${n} nhân vật`,
  ko: (n) => `${n}건`,
};

const equipmentTranslations = {
  ja: {
    dialogTitle: "キャラクター装備ランキング",
    dialogDescription:
      "装備数は同じキャラを複数編成した分も数え、使用率は同じプレイヤーを1人として計算します。",
    characterPlayers: "キャラ使用人数",
    skillInfo: "スキル情報",
    skillEffects: "スキル効果",
    skillLoading: "スキル情報を読み込んでいます…",
    skillUnavailable: "スキル情報を取得できませんでした。少し待ってから、もう一度キャラを開いてください。",
    characterDetailHint: "キャラ名をタップすると詳細情報を開きます",
    equipmentTapHint: "装備をタップすると効果（基本効果・スキル＋）が見れます",
    basicEffect: "基本効果",
    skillPlus: "スキル＋",
    noneEffect: "なし",
    equipLoading: "装備効果を読み込んでいます…",
    equipUnavailable: "装備効果を取得できませんでした。",
    weapon: "武器",
    armor: "防具",
    accessory: "アクセサリー",
    equipment: "装備",
    equipmentCount: "装備数",
    equipmentPlayers: "使用人数",
    rate: "使用率",
    noEquipment: "このカテゴリの装備データはありません。",
    equipmentUnit: "個",
    close: "閉じる",
  },
  en: {
    dialogTitle: "Character Equipment Ranking",
    dialogDescription:
      "Every character copy counts toward equipment count; each player counts once for usage rate.",
    characterPlayers: "Character players",
    skillInfo: "Skills",
    skillEffects: "Skill effects",
    skillLoading: "Loading skill information…",
    skillUnavailable: "Skill information is unavailable. Please wait a moment and open the character again.",
    characterDetailHint: "Tap the character name to open full details",
    equipmentTapHint: "Tap gear to view effects (Basic & SKILL+)",
    basicEffect: "Basic Effects",
    skillPlus: "SKILL+",
    noneEffect: "None",
    equipLoading: "Loading equipment effects…",
    equipUnavailable: "Equipment effects are unavailable.",
    weapon: "Weapon",
    armor: "Armor",
    accessory: "Accessory",
    equipment: "Equipment",
    equipmentCount: "Equipment count",
    equipmentPlayers: "Players using",
    rate: "Usage rate",
    noEquipment: "No equipment data is available for this category.",
    equipmentUnit: " items",
    close: "Close",
  },
  zh: {
    dialogTitle: "角色裝備排行",
    dialogDescription: "裝備數會計入重複編成；使用率則以每位玩家僅計一次。",
    characterPlayers: "角色使用人數",
    skillInfo: "技能資訊",
    skillEffects: "技能效果",
    skillLoading: "正在載入技能資訊…",
    skillUnavailable: "目前無法取得技能資訊。請稍候片刻後重新開啟角色。",
    characterDetailHint: "點選角色名稱即可開啟詳細資訊",
    equipmentTapHint: "點選裝備即可查看效果（基本效果・技能＋）",
    basicEffect: "基本效果",
    skillPlus: "技能＋",
    noneEffect: "無",
    equipLoading: "正在載入裝備效果…",
    equipUnavailable: "目前無法取得裝備效果。",
    weapon: "武器",
    armor: "防具",
    accessory: "飾品",
    equipment: "裝備",
    equipmentCount: "裝備數",
    equipmentPlayers: "使用人數",
    rate: "使用率",
    noEquipment: "此分類沒有裝備資料。",
    equipmentUnit: "件",
    close: "關閉",
  },
  th: {
    dialogTitle: "อันดับอุปกรณ์ตัวละคร",
    dialogDescription: "จำนวนอุปกรณ์นับตัวละครที่ซ้ำ ส่วนอัตราใช้จะนับผู้เล่นเพียงครั้งเดียว",
    characterPlayers: "ผู้ใช้ตัวละคร",
    skillInfo: "ข้อมูลสกิล",
    skillEffects: "เอฟเฟกต์สกิล",
    skillLoading: "กำลังโหลดข้อมูลสกิล…",
    skillUnavailable: "ไม่สามารถโหลดข้อมูลสกิลได้ โปรดรอสักครู่แล้วเปิดตัวละครอีกครั้ง",
    characterDetailHint: "แตะชื่อตัวละครเพื่อเปิดข้อมูลโดยละเอียด",
    equipmentTapHint: "แตะอุปกรณ์เพื่อดูเอฟเฟกต์ (พื้นฐาน & SKILL+)",
    basicEffect: "เอฟเฟกต์พื้นฐาน",
    skillPlus: "SKILL+",
    noneEffect: "ไม่มี",
    equipLoading: "กำลังโหลดเอฟเฟกต์อุปกรณ์…",
    equipUnavailable: "ไม่สามารถโหลดเอฟเฟกต์อุปกรณ์ได้",
    weapon: "อาวุธ",
    armor: "เกราะ",
    accessory: "เครื่องประดับ",
    equipment: "อุปกรณ์",
    equipmentCount: "จำนวนอุปกรณ์",
    equipmentPlayers: "ผู้ใช้",
    rate: "อัตราการใช้",
    noEquipment: "ไม่มีข้อมูลอุปกรณ์สำหรับหมวดหมู่นี้",
    equipmentUnit: " ชิ้น",
    close: "ปิด",
  },
  id: {
    dialogTitle: "Peringkat Perlengkapan Karakter",
    dialogDescription:
      "Jumlah perlengkapan menghitung karakter ganda, sedangkan tingkat penggunaan menghitung tiap pemain sekali.",
    characterPlayers: "Pemain karakter",
    weapon: "Senjata",
    armor: "Pelindung",
    accessory: "Aksesori",
    equipment: "Perlengkapan",
    equipmentCount: "Jumlah perlengkapan",
    equipmentPlayers: "Pemain pengguna",
    rate: "Tingkat penggunaan",
    noEquipment: "Tidak ada data perlengkapan untuk kategori ini.",
    equipmentUnit: " item",
    close: "Tutup",
  },
  vi: {
    dialogTitle: "Xếp hạng trang bị nhân vật",
    dialogDescription:
      "Số trang bị tính cả nhân vật trùng lặp, còn tỷ lệ sử dụng chỉ tính mỗi người chơi một lần.",
    characterPlayers: "Người dùng nhân vật",
    weapon: "Vũ khí",
    armor: "Giáp",
    accessory: "Phụ kiện",
    equipment: "Trang bị",
    equipmentCount: "Số trang bị",
    equipmentPlayers: "Người sử dụng",
    rate: "Tỷ lệ sử dụng",
    noEquipment: "Không có dữ liệu trang bị cho danh mục này.",
    equipmentUnit: " món",
    close: "Đóng",
  },
  ko: {
    dialogTitle: "캐릭터 장비 순위",
    dialogDescription:
      "장비 수는 중복 편성도 모두 세고, 사용률은 플레이어를 한 명으로만 계산합니다.",
    characterPlayers: "캐릭터 사용 인원",
    weapon: "무기",
    armor: "방어구",
    accessory: "액세서리",
    equipment: "장비",
    equipmentCount: "장비 수",
    equipmentPlayers: "사용 인원",
    rate: "사용률",
    noEquipment: "이 분류의 장비 데이터가 없습니다.",
    equipmentUnit: "개",
    close: "닫기",
  },
};

const EQUIPMENT_TYPES = [
  ["WEAPON", "weapon"],
  ["ARMOR", "armor"],
  ["ACC", "accessory"],
];

const TAP_HINT = {
  ja: "キャラクターをタップすると、装備ランキングとキャラ情報が見れます。",
  en: "Tap a character to view its equipment ranking and character information.",
  zh: "點選角色即可查看裝備排名與角色資訊。",
  th: "แตะตัวละครเพื่อดูอันดับอุปกรณ์และข้อมูลตัวละคร",
  id: "Ketuk karakter untuk melihat peringkat perlengkapan dan informasi karakter.",
  vi: "Chạm vào nhân vật để xem xếp hạng trang bị và thông tin nhân vật.",
  ko: "캐릭터를 탭하면 장비 순위와 캐릭터 정보를 볼 수 있습니다.",
};

const STATUS_TEXT = {
  ja: {
    healthy: "正常更新",
    partial: "一部更新・再取得中",
    partialMessage: "200人に満たないため、取得できた人数で一時更新しています。監視処理が完全取得を再試行します。",
    delayed: "更新が少し遅れています。監視処理が再集\u2060計を試みます。",
    stale: "更新が2時間以上遅れています。前回の正常データを表示中です。",
    sourceStale: "取得元のPvPデータが長時間更新されていません。比較値は正常な履歴が確認できる期間のみ表示します。",
    sourceStaleBadge: "取得元更新待ち",
    refresh: "今すぐ再読込",
    refreshing: "再読込中…",
    refreshError:
      "最新データの取得に失敗しました。表示中の正常データは保持しています。",
    separator: "・",
    coverageSuffix: "人",
    errors: "取得エラー",
    equipment: "装備",
    duration: "集\u2060計",
    seconds: "秒",
    rankNew: "新",
    rankHour: "1時間前",
    rankDay: "前日締め",
    rankWeek: "先週締め",
    rankMonth: "先月締め",
    rankComparison: "とのキャラ数比較",
    rankHistoryPending: "履歴待ち",
    rankComparisonInvalid: "比較データ不備",
    rankSourcePending: "更新待ち",
  },
  en: {
    healthy: "Up to date",
    partial: "Partial update · retrying",
    partialMessage: "A verified partial sample is shown while the watchdog retries all 200 players.",
    delayed: "The update is delayed. The watchdog will retry collection.",
    stale: "Over two hours late. Showing the last verified dataset.",
    sourceStale: "The source PvP data has not changed for an extended period. Comparisons appear only when a verified baseline exists.",
    sourceStaleBadge: "Source update pending",
    refresh: "Refresh now",
    refreshing: "Refreshing…",
    refreshError:
      "Could not fetch the latest data. The verified data on screen was kept.",
    separator: " · ",
    coverageSuffix: " players",
    errors: "fetch errors ",
    equipment: "equipment ",
    duration: "collected in ",
    seconds: "s",
    rankNew: "NEW",
    rankHour: "1 hour ago",
    rankDay: "Previous-day close",
    rankWeek: "Previous-week close",
    rankMonth: "Previous-month close",
    rankComparison: "character count comparison",
    rankHistoryPending: "History pending",
    rankComparisonInvalid: "Comparison data error",
    rankSourcePending: "Source update pending",
  },
  zh: {
    healthy: "更新正常",
    partial: "部分更新・重試中",
    partialMessage: "目前顯示已驗證的實際人數，監控程序會繼續重試取得 200 人。",
    delayed: "更新稍有延遲，監控程序將嘗試重新收集。",
    stale: "更新已延遲超過2小時，目前顯示上次驗證成功的資料。",
    sourceStale: "來源 PvP 資料長時間未更新。只有存在已驗證的基準資料時才顯示比較值。",
    sourceStaleBadge: "等待來源更新",
    refresh: "立即重新載入",
    refreshing: "重新載入中…",
    refreshError: "無法取得最新資料，畫面上的已驗證資料仍會保留。",
    separator: "・",
    coverageSuffix: "人",
    errors: "取得錯誤",
    equipment: "裝備",
    duration: "收集",
    seconds: "秒",
    rankNew: "新",
    rankHour: "1小時前",
    rankDay: "前日結算",
    rankWeek: "上週結算",
    rankMonth: "上月結算",
    rankComparison: "的角色數量比較",
    rankHistoryPending: "等待歷史資料",
    rankComparisonInvalid: "比較資料錯誤",
    rankSourcePending: "等待來源更新",
  },
  th: {
    healthy: "อัปเดตปกติ",
    partial: "อัปเดตบางส่วน・กำลังลองใหม่",
    partialMessage: "กำลังแสดงจำนวนที่ตรวจสอบแล้ว และระบบจะลองเก็บให้ครบ 200 คนต่อไป",
    delayed: "การอัปเดตล่าช้า ระบบตรวจสอบจะลองรวบรวมใหม่",
    stale: "ล่าช้าเกิน 2 ชั่วโมง กำลังแสดงข้อมูลล่าสุดที่ผ่านการตรวจสอบ",
    sourceStale: "ข้อมูล PvP ต้นทางไม่ได้อัปเดตเป็นเวลานาน จะแสดงค่าการเปรียบเทียบเฉพาะช่วงที่มีข้อมูลฐานซึ่งตรวจสอบแล้ว",
    sourceStaleBadge: "รอแหล่งข้อมูลอัปเดต",
    refresh: "โหลดใหม่ตอนนี้",
    refreshing: "กำลังโหลดใหม่…",
    refreshError: "ดึงข้อมูลล่าสุดไม่ได้ แต่ยังคงข้อมูลที่ตรวจสอบแล้วบนหน้าจอ",
    separator: " · ",
    coverageSuffix: " คน",
    errors: "ข้อผิดพลาด ",
    equipment: "อุปกรณ์ ",
    duration: "รวบรวม ",
    seconds: " วินาที",
    rankNew: "ใหม่",
    rankHour: "1 ชั่วโมงก่อน",
    rankDay: "ปิดยอดวันก่อน",
    rankWeek: "ปิดยอดสัปดาห์ก่อน",
    rankMonth: "ปิดยอดเดือนก่อน",
    rankComparison: "เปรียบเทียบจำนวนตัวละคร",
    rankHistoryPending: "รอประวัติข้อมูล",
    rankComparisonInvalid: "ข้อมูลเปรียบเทียบผิดพลาด",
    rankSourcePending: "รอแหล่งข้อมูลอัปเดต",
  },
  id: {
    healthy: "Pembaruan normal",
    partial: "Pembaruan sebagian · mencoba lagi",
    partialMessage: "Jumlah terverifikasi ditampilkan sementara sistem terus mencoba memperoleh 200 pemain.",
    delayed: "Pembaruan terlambat. Pengawas akan mencoba mengumpulkan ulang.",
    stale: "Terlambat lebih dari 2 jam. Menampilkan data terverifikasi terakhir.",
    refresh: "Muat ulang",
    refreshing: "Memuat ulang…",
    refreshError:
      "Data terbaru gagal diambil. Data terverifikasi di layar tetap dipertahankan.",
    separator: " · ",
    coverageSuffix: " pemain",
    errors: "galat ",
    equipment: "perlengkapan ",
    duration: "dikumpulkan ",
    seconds: " dtk",
    rankNew: "BARU",
    rankHour: "1 jam lalu",
    rankDay: "Penutupan hari sebelumnya",
    rankWeek: "Penutupan minggu sebelumnya",
    rankMonth: "Penutupan bulan sebelumnya",
    rankComparison: "perbandingan jumlah karakter",
    rankHistoryPending: "Menunggu riwayat",
  },
  vi: {
    healthy: "Cập nhật bình thường",
    partial: "Cập nhật một phần · đang thử lại",
    partialMessage: "Đang hiển thị số người đã xác minh trong khi hệ thống tiếp tục thử đủ 200 người.",
    delayed: "Cập nhật bị chậm. Trình giám sát sẽ thử thu thập lại.",
    stale: "Chậm hơn 2 giờ. Đang hiển thị dữ liệu đã xác minh gần nhất.",
    refresh: "Tải lại ngay",
    refreshing: "Đang tải lại…",
    refreshError:
      "Không lấy được dữ liệu mới nhất. Dữ liệu đã xác minh trên màn hình vẫn được giữ.",
    separator: " · ",
    coverageSuffix: " người",
    errors: "lỗi ",
    equipment: "trang bị ",
    duration: "thu thập ",
    seconds: " giây",
    rankNew: "MỚI",
    rankHour: "1 giờ trước",
    rankDay: "Chốt ngày trước",
    rankWeek: "Chốt tuần trước",
    rankMonth: "Chốt tháng trước",
    rankComparison: "so sánh số nhân vật",
    rankHistoryPending: "Đang chờ lịch sử",
  },
  ko: {
    healthy: "정상 업데이트",
    partial: "일부 업데이트・재시도 중",
    partialMessage: "확인된 실제 인원을 표시하며 감시 시스템이 200명 전체 수집을 계속 시도합니다.",
    delayed: "업데이트가 지연되었습니다. 감시 작업이 재집계를 시도합니다.",
    stale: "2시간 이상 지연되어 마지막 정상 데이터를 표시하고 있습니다.",
    refresh: "지금 새로고침",
    refreshing: "새로고침 중…",
    refreshError:
      "최신 데이터를 가져오지 못했습니다. 화면의 정상 데이터는 유지됩니다.",
    separator: " · ",
    coverageSuffix: "명",
    errors: "수집 오류 ",
    equipment: "장비 ",
    duration: "집계 ",
    seconds: "초",
    rankNew: "신규",
    rankHour: "1시간 전",
    rankDay: "전일 마감",
    rankWeek: "전주 마감",
    rankMonth: "전월 마감",
    rankComparison: "캐릭터 수 비교",
    rankHistoryPending: "기록 대기",
  },
};

const SOURCE_STATUS_NOTICE = Object.freeze({
  ja: Object.freeze({
    title: "お知らせ",
    message:
      "お使いいただきありがとうございます。皆さまのご利用が励みになっております。\n\nただ今、情報源としているPvPトラッカーサイトにて画面の表示エラーが発生しておりますが、情報源サイト側の編成データ自体は正常に機能しております。\n\nそのため当サイトでのデータ取得・集計（キャラ数情報など）も問題ございませんが、一部の画像のみ暫定表示となっております。\n\nデータ元の正規画像が更新され次第、正常な画像へ自動的に切り替わります。\nご安心の上、ご利用頂けますと幸いです。",
  }),
  en: Object.freeze({
    title: "Notice",
    message:
      "Thank you for using the site. Your support motivates us.\n\nThe PvP Tracker used as our data source is currently experiencing a display error.\n\nTeam-composition data is still collected and aggregated normally here, but some images are temporary.\n\nOfficial images will switch automatically once the source begins serving them. Thank you for your understanding.",
  }),
  zh: Object.freeze({
    title: "公告",
    message:
      "感謝您使用本站，您的支持是我們持續維護的動力。\n\n目前作為資料來源的 PvP Tracker 發生顯示錯誤。\n\n本站的編成資料取得與統計仍正常運作，但部分圖片為暫時顯示。\n\n資料來源開始提供正式圖片後，本站會自動切換。感謝您的理解與使用。",
  }),
  th: Object.freeze({
    title: "ประกาศ",
    message:
      "ขอบคุณที่ใช้เว็บไซต์ การสนับสนุนของคุณเป็นกำลังใจให้เรา\n\nขณะนี้ PvP Tracker ซึ่งเป็นแหล่งข้อมูลเกิดข้อผิดพลาดในการแสดงผล\n\nการรับและรวบรวมข้อมูลทีมของเว็บไซต์นี้ยังทำงานปกติ แต่รูปภาพบางส่วนเป็นภาพชั่วคราว\n\nเมื่อแหล่งข้อมูลเผยแพร่รูปภาพทางการแล้ว เว็บไซต์จะสลับให้อัตโนมัติ ขอบคุณสำหรับความเข้าใจ",
  }),
  id: Object.freeze({
    title: "Pemberitahuan",
    message:
      "Terima kasih telah menggunakan situs ini. Dukungan Anda menjadi semangat kami.\n\nPvP Tracker yang digunakan sebagai sumber data sedang mengalami kesalahan tampilan.\n\nPengambilan dan penghitungan data susunan tim di situs ini tetap berjalan normal, tetapi beberapa gambar bersifat sementara.\n\nGambar resmi akan beralih otomatis setelah tersedia dari sumber data. Terima kasih atas pengertiannya.",
  }),
  vi: Object.freeze({
    title: "Thông báo",
    message:
      "Cảm ơn bạn đã sử dụng trang web. Sự ủng hộ của bạn là động lực của chúng tôi.\n\nPvP Tracker, nguồn dữ liệu của trang, hiện gặp lỗi hiển thị.\n\nViệc lấy và tổng hợp dữ liệu đội hình trên trang vẫn hoạt động bình thường, nhưng một số hình ảnh chỉ là tạm thời.\n\nHình ảnh chính thức sẽ tự động được chuyển sang khi nguồn dữ liệu cung cấp. Cảm ơn bạn đã thông cảm.",
  }),
  ko: Object.freeze({
    title: "안내",
    message:
      "이용해 주셔서 감사합니다. 여러분의 이용이 큰 힘이 됩니다.\n\n현재 데이터 출처인 PvP 트래커에서 표시 오류가 발생하고 있습니다.\n\n이 사이트의 편성 데이터 수집 및 집계는 정상적으로 이루어지고 있으나, 일부 이미지는 임시 표시입니다.\n\n데이터 출처에서 정식 이미지를 제공하면 자동으로 전환됩니다. 계속 이용해 주시면 감사하겠습니다.",
  }),
});

const translations = {
  ja: {
    title: "LINEレンジャー レジェンド帯キャラ集\u2060計",
    description:
      "レジェンド帯プレイヤーの防衛チームから、キャラクターの編成数と採用率を集\u2060計しています。",
    loading: "集\u2060計データを読み込んでいます。",
    league: "リーグ",
    players: "集\u2060計人数",
    slots: "全編成キャラ数",
    characters: "キャラ種類数",
    updated: "最終更新",
    summaryAria: "集計概要",
    rankPeriodSelectorAria: "キャラ数比較の基準時刻",
    rankPeriodOptionsAria: "比較する時点を選択",
    ranking: "キャラクターランキング",
    rankingDescription: "編成数が多い順に表示しています。",
    rank: "順位",
    character: "キャラクター",
    occurrence: "編成数",
    playerCount: "採用人数",
    rate: "採用率",
    method: "集\u2060計方法",
    method1:
      "編成数は、各プレイヤーの防衛チームに編成されたキャラクターの総数です。",
    method2:
      "同じプレイヤーが同一キャラクターを複数体使用している場合、編成数には使用された体数分を加算します。",
    method3:
      "採用人数は、そのキャラクターを1体以上使用したプレイヤー数です。",
    method4:
      "同じプレイヤーが同一キャラクターを複数体使用していても、採用人数では1人として計算します。",
    method5:
      "採用率は「採用人数 ÷ 集\u2060計人数」で計算します。",
    method6:
      "主集\u2060計と独立した監視処理が更新時刻を確認し、遅延時は再集\u2060計します。",
    method7:
      "本サイトは非公式サイトであり、ゲーム運営元とは関係ありません。",
    method8:
      "比較は、\n「1時間前」は直近1時間の正常集\u2060計。\n「前日締め」は前日22〜23\u2060時。\n「先週締め」は前週日曜日22〜23\u2060時。\n「先月締め」は前月末日22〜23\u2060時の正常集\u2060計を基準にしています。\n23\u2060時台を優先し、取得できない場合は22時台を使用します。",
    source: "データ出典:",
    footer: "非公式・ファン作成の統計ページ",
    noData:
      "まだ集\u2060計データがありません。GitHub Actionsを実行してください。",
    stale:
      "最終更新から2日以上経過しています。集\u2060計処理が停止している可能性があります。",
    dataError: "集\u2060計データの形式が正しくありません。",
    charactersMissing: "キャラクター一覧が存在しません。",
    playersInvalid: "集\u2060計人数が正しくありません。",
    characterInvalid: "キャラクターデータが正しくありません。",
    imageInvalid: "キャラクター画像が正しくありません。",
    occurrenceInvalid: "編成数が正しくありません。",
    playerCountInvalid: "採用人数が正しくありません。",
    playerCountTooHigh: "採用人数が集\u2060計人数を超えています。",
    occurrenceTooLow: "編成数が採用人数より少なくなっています。",
    fetchError: "集\u2060計データを取得できませんでした。",
    loadError: "集\u2060計データの読み込みに失敗しました。",
    notCollected: "未集\u2060計",
    unknown: "不明",
    units: {
      occurrence: "体",
      players: "人",
      characters: "種類",
    },
  },

  en: {
    title: "LINE Rangers Legend Tier Character Statistics",
    description:
      "Character team counts and usage rates are calculated from defense teams of Legend-tier players.",
    loading: "Loading statistics...",
    league: "League",
    players: "Players Sampled",
    slots: "Total Character Slots",
    characters: "Character Types",
    updated: "Last Updated",
    summaryAria: "Statistics summary",
    rankPeriodSelectorAria: "Character count comparison baseline",
    rankPeriodOptionsAria: "Choose a comparison time",
    ranking: "Character Ranking",
    rankingDescription: "Sorted by team count.",
    rank: "Rank",
    character: "Character",
    occurrence: "Team Count",
    playerCount: "Players Using",
    rate: "Usage Rate",
    method: "Methodology",
    method1:
      "Team count is the total number of characters used in the defense teams of all sampled players.",
    method2:
      "If a player uses the same character multiple times, each copy is counted separately.",
    method3:
      "Players using is the number of players who use the character at least once.",
    method4:
      "Multiple copies of the same character by one player still count as one player.",
    method5:
      "Usage rate is calculated as Players Using ÷ Players Sampled.",
    method6:
      "The collector and an independent watchdog verify freshness and retry delayed updates.",
    method7:
      "This is an unofficial fan-made site and is not affiliated with the game operator.",
    method8:
      "Changes use a verified snapshot about one hour earlier, the previous-day close (22:00–23:59 JST), the previous Sunday close, or the previous month-end close. A 23:xx result is preferred; 22:xx is used when needed.",
    source: "Data Source:",
    footer: "Unofficial fan-made statistics page",
    noData:
      "No statistics are available yet. Please run GitHub Actions.",
    stale:
      "More than two days have passed since the last update. The statistics process may have stopped.",
    dataError: "The statistics data format is invalid.",
    charactersMissing: "The character list is missing.",
    playersInvalid: "The number of sampled players is invalid.",
    characterInvalid: "The character data is invalid.",
    imageInvalid: "The character image is invalid.",
    occurrenceInvalid: "The team count is invalid.",
    playerCountInvalid: "The player count is invalid.",
    playerCountTooHigh:
      "The number of players using a character exceeds the number of sampled players.",
    occurrenceTooLow:
      "The team count is lower than the number of players using the character.",
    fetchError: "Could not retrieve the statistics.",
    loadError: "Failed to load the statistics.",
    notCollected: "Not collected",
    unknown: "Unknown",
    units: {
      occurrence: "",
      players: "",
      characters: "",
    },
  },

  zh: {
    title: "LINE Rangers 傳奇聯盟角色統計",
    description:
      "根據傳奇聯盟玩家的防守隊伍，統計角色的編成數與使用率。",
    loading: "正在載入統計資料……",
    league: "聯盟",
    players: "統計人數",
    slots: "角色總編成數",
    characters: "角色種類數",
    updated: "最後更新",
    summaryAria: "統計摘要",
    rankPeriodSelectorAria: "角色數量比較基準",
    rankPeriodOptionsAria: "選擇比較時間",
    ranking: "角色排名",
    rankingDescription: "依編成數由高至低排列。",
    rank: "排名",
    character: "角色",
    occurrence: "編成數",
    playerCount: "使用人數",
    rate: "使用率",
    method: "統計方法",
    method1: "編成數是所有統計玩家防守隊伍中使用的角色總數。",
    method2: "如果同一玩家使用相同角色多次，每一隻都會分別計算。",
    method3: "使用人數是至少使用該角色一次的玩家人數。",
    method4: "即使同一玩家使用相同角色多次，使用人數仍只計算1人。",
    method5: "使用率 = 使用人數 ÷ 統計人數。",
    method6: "主收集程序與獨立監控會檢查資料新鮮度，延遲時自動重試。",
    method7: "本網站為非官方粉絲製作，與遊戲營運商沒有關係。",
    method8: "變動會與約1小時前、前日結算、前週日結算或前月末結算的正常資料比較。結算以日本時間22〜23\u2060時為準，優先使用23\u2060時台，必要時使用22時台。",
    source: "資料來源：",
    footer: "非官方・粉絲製作的統計頁面",
    noData: "目前還沒有統計資料。請執行 GitHub Actions。",
    stale: "距離最後更新已超過2天，統計程序可能已停止。",
    dataError: "統計資料格式不正確。",
    charactersMissing: "找不到角色列表。",
    playersInvalid: "統計人數不正確。",
    characterInvalid: "角色資料不正確。",
    imageInvalid: "角色圖片不正確。",
    occurrenceInvalid: "編成數不正確。",
    playerCountInvalid: "使用人數不正確。",
    playerCountTooHigh: "使用人數超過統計人數。",
    occurrenceTooLow: "編成數少於使用人數。",
    fetchError: "無法取得統計資料。",
    loadError: "統計資料載入失敗。",
    notCollected: "尚未統計",
    unknown: "未知",
    units: {
      occurrence: "體",
      players: "人",
      characters: "種",
    },
  },

  th: {
    title: "สถิติตัวละคร LINE Rangers ระดับ Legend",
    description:
      "สถิติจำนวนการจัดทีมและอัตราการใช้งานตัวละครจากทีมป้องกันของผู้เล่นระดับ Legend",
    loading: "กำลังโหลดข้อมูลสถิติ...",
    league: "ลีก",
    players: "จำนวนผู้เล่นที่รวบรวม",
    slots: "จำนวนตัวละครทั้งหมด",
    characters: "จำนวนประเภทตัวละคร",
    updated: "อัปเดตล่าสุด",
    summaryAria: "สรุปสถิติ",
    rankPeriodSelectorAria: "เกณฑ์เวลาเปรียบเทียบจำนวนตัวละคร",
    rankPeriodOptionsAria: "เลือกช่วงเวลาสำหรับเปรียบเทียบ",
    ranking: "อันดับตัวละคร",
    rankingDescription: "เรียงตามจำนวนการจัดทีมจากมากไปน้อย",
    rank: "อันดับ",
    character: "ตัวละคร",
    occurrence: "จำนวนการจัดทีม",
    playerCount: "จำนวนผู้ใช้",
    rate: "อัตราการใช้งาน",
    method: "วิธีการรวบรวมข้อมูล",
    method1:
      "จำนวนการจัดทีมคือจำนวนตัวละครทั้งหมดที่ใช้ในทีมป้องกันของผู้เล่นที่นำมาคำนวณ",
    method2:
      "หากผู้เล่นคนเดียวใช้ตัวละครเดียวกันหลายตัว จะนับแยกตามจำนวนตัวละครที่ใช้",
    method3:
      "จำนวนผู้ใช้คือจำนวนผู้เล่นที่ใช้ตัวละครนั้นอย่างน้อย 1 ตัว",
    method4:
      "แม้ผู้เล่นคนเดียวจะใช้ตัวละครเดียวกันหลายตัว จะนับเป็นผู้เล่นเพียง 1 คน",
    method5: "อัตราการใช้งาน = จำนวนผู้ใช้ ÷ จำนวนผู้เล่นที่รวบรวม",
    method6: "ตัวรวบรวมหลักและระบบตรวจสอบอิสระจะตรวจเวลาและลองใหม่เมื่ออัปเดตล่าช้า",
    method7:
      "เว็บไซต์นี้เป็นเว็บไซต์แฟนเมดอย่างไม่เป็นทางการและไม่มีความเกี่ยวข้องกับผู้ให้บริการเกม",
    method8: "ความเปลี่ยนแปลงเปรียบเทียบกับข้อมูลปกติเมื่อราว 1 ชั่วโมงก่อน ยอดปิดวันก่อน ยอดปิดวันอาทิตย์ก่อน หรือยอดปิดสิ้นเดือนก่อน โดยยอดปิดใช้ช่วง 22:00–23:59 JST และเลือกข้อมูลช่วง 23 นาฬิกาก่อน",
    source: "แหล่งข้อมูล:",
    footer: "หน้าสถิติที่สร้างโดยแฟนคลับอย่างไม่เป็นทางการ",
    noData: "ยังไม่มีข้อมูลสถิติ กรุณาเรียกใช้ GitHub Actions",
    stale:
      "ผ่านไปมากกว่า 2 วันนับจากการอัปเดตครั้งล่าสุด กระบวนการรวบรวมข้อมูลอาจหยุดทำงาน",
    dataError: "รูปแบบข้อมูลสถิติไม่ถูกต้อง",
    charactersMissing: "ไม่พบรายการตัวละคร",
    playersInvalid: "จำนวนผู้เล่นที่รวบรวมไม่ถูกต้อง",
    characterInvalid: "ข้อมูลตัวละครไม่ถูกต้อง",
    imageInvalid: "รูปภาพตัวละครไม่ถูกต้อง",
    occurrenceInvalid: "จำนวนการจัดทีมไม่ถูกต้อง",
    playerCountInvalid: "จำนวนผู้ใช้ไม่ถูกต้อง",
    playerCountTooHigh: "จำนวนผู้ใช้มากกว่าจำนวนผู้เล่นที่รวบรวม",
    occurrenceTooLow: "จำนวนการจัดทีมต่ำกว่าจำนวนผู้ใช้",
    fetchError: "ไม่สามารถรับข้อมูลสถิติได้",
    loadError: "ไม่สามารถโหลดข้อมูลสถิติได้",
    notCollected: "ยังไม่ได้รวบรวม",
    unknown: "ไม่ทราบ",
    units: {
      occurrence: " ตัว",
      players: " คน",
      characters: " ประเภท",
    },
  },

  id: {
    title: "Statistik Karakter LINE Rangers Tier Legend",
    description:
      "Jumlah penggunaan karakter dan tingkat penggunaan dihitung dari tim pertahanan pemain Tier Legend.",
    loading: "Memuat statistik...",
    league: "Liga",
    players: "Jumlah Pemain",
    slots: "Total Slot Karakter",
    characters: "Jenis Karakter",
    updated: "Terakhir Diperbarui",
    ranking: "Peringkat Karakter",
    rankingDescription: "Diurutkan berdasarkan jumlah penggunaan.",
    rank: "Peringkat",
    character: "Karakter",
    occurrence: "Jumlah Penggunaan",
    playerCount: "Pemain yang Menggunakan",
    rate: "Tingkat Penggunaan",
    method: "Metode Pengumpulan",
    method1:
      "Jumlah penggunaan adalah total karakter yang digunakan dalam tim pertahanan seluruh pemain yang dihitung.",
    method2:
      "Jika satu pemain menggunakan karakter yang sama beberapa kali, setiap karakter dihitung secara terpisah.",
    method3:
      "Pemain yang menggunakan adalah jumlah pemain yang menggunakan karakter tersebut setidaknya satu kali.",
    method4:
      "Meskipun satu pemain menggunakan karakter yang sama beberapa kali, pemain tersebut tetap dihitung satu orang.",
    method5: "Tingkat penggunaan = Pemain yang Menggunakan ÷ Jumlah Pemain.",
    method6:
      "Pengumpul utama dan pengawas independen memeriksa kesegaran serta mencoba ulang jika terlambat.",
    method7:
      "Situs ini adalah situs penggemar tidak resmi dan tidak berafiliasi dengan pengelola game.",
    method8: "Perubahan dibandingkan dengan data terverifikasi sekitar satu jam sebelumnya, penutupan hari sebelumnya, Minggu sebelumnya, atau akhir bulan sebelumnya. Penutupan memakai 22.00–23.59 JST dan mengutamakan hasil pukul 23.xx.",
    source: "Sumber Data:",
    footer: "Halaman statistik buatan penggemar tidak resmi",
    noData: "Belum ada data statistik. Silakan jalankan GitHub Actions.",
    stale:
      "Sudah lebih dari 2 hari sejak pembaruan terakhir. Proses statistik mungkin berhenti.",
    dataError: "Format data statistik tidak valid.",
    charactersMissing: "Daftar karakter tidak ditemukan.",
    playersInvalid: "Jumlah pemain tidak valid.",
    characterInvalid: "Data karakter tidak valid.",
    imageInvalid: "Gambar karakter tidak valid.",
    occurrenceInvalid: "Jumlah penggunaan tidak valid.",
    playerCountInvalid: "Jumlah pemain tidak valid.",
    playerCountTooHigh:
      "Jumlah pemain yang menggunakan melebihi jumlah pemain yang dihitung.",
    occurrenceTooLow:
      "Jumlah penggunaan lebih rendah daripada jumlah pemain yang menggunakan.",
    fetchError: "Tidak dapat mengambil data statistik.",
    loadError: "Gagal memuat data statistik.",
    notCollected: "Belum dikumpulkan",
    unknown: "Tidak diketahui",
    units: {
      occurrence: "",
      players: "",
      characters: " jenis",
    },
  },

  vi: {
    title: "Thống kê nhân vật LINE Rangers hạng Legend",
    description:
      "Thống kê số lần xếp đội và tỷ lệ sử dụng nhân vật từ đội phòng thủ của người chơi hạng Legend.",
    loading: "Đang tải dữ liệu thống kê...",
    league: "Giải đấu",
    players: "Số người được thống kê",
    slots: "Tổng số nhân vật",
    characters: "Số loại nhân vật",
    updated: "Cập nhật lần cuối",
    ranking: "Xếp hạng nhân vật",
    rankingDescription: "Sắp xếp theo số lần xếp đội từ cao xuống thấp.",
    rank: "Hạng",
    character: "Nhân vật",
    occurrence: "Số lần xếp đội",
    playerCount: "Số người sử dụng",
    rate: "Tỷ lệ sử dụng",
    method: "Phương pháp thống kê",
    method1:
      "Số lần xếp đội là tổng số nhân vật được sử dụng trong đội phòng thủ của tất cả người chơi được thống kê.",
    method2:
      "Nếu một người chơi sử dụng cùng một nhân vật nhiều lần, mỗi nhân vật được tính riêng.",
    method3:
      "Số người sử dụng là số người chơi sử dụng nhân vật đó ít nhất một lần.",
    method4:
      "Dù một người chơi sử dụng cùng một nhân vật nhiều lần, người chơi đó vẫn chỉ được tính là một người.",
    method5: "Tỷ lệ sử dụng = Số người sử dụng ÷ Số người được thống kê.",
    method6: "Bộ thu thập chính và trình giám sát độc lập kiểm tra độ mới và thử lại khi chậm.",
    method7:
      "Đây là trang do người hâm mộ tạo ra, không chính thức và không liên quan đến nhà vận hành trò chơi.",
    method8: "Biến động được so sánh với dữ liệu đã xác minh khoảng một giờ trước, chốt ngày trước, chốt Chủ nhật trước hoặc chốt cuối tháng trước. Mốc chốt dùng 22:00–23:59 JST và ưu tiên dữ liệu 23:xx.",
    source: "Nguồn dữ liệu:",
    footer: "Trang thống kê không chính thức do người hâm mộ tạo",
    noData: "Chưa có dữ liệu thống kê. Vui lòng chạy GitHub Actions.",
    stale:
      "Đã hơn 2 ngày kể từ lần cập nhật cuối. Quá trình thống kê có thể đã dừng.",
    dataError: "Định dạng dữ liệu thống kê không hợp lệ.",
    charactersMissing: "Không tìm thấy danh sách nhân vật.",
    playersInvalid: "Số người được thống kê không hợp lệ.",
    characterInvalid: "Dữ liệu nhân vật không hợp lệ.",
    imageInvalid: "Hình ảnh nhân vật không hợp lệ.",
    occurrenceInvalid: "Số lần xếp đội không hợp lệ.",
    playerCountInvalid: "Số người sử dụng không hợp lệ.",
    playerCountTooHigh: "Số người sử dụng vượt quá số người được thống kê.",
    occurrenceTooLow: "Số lần xếp đội thấp hơn số người sử dụng.",
    fetchError: "Không thể lấy dữ liệu thống kê.",
    loadError: "Không thể tải dữ liệu thống kê.",
    notCollected: "Chưa thống kê",
    unknown: "Không rõ",
    units: {
      occurrence: "",
      players: "",
      characters: " loại",
    },
  },

  ko: {
    title: "LINE Rangers 레전드 티어 캐릭터 통계",
    description:
      "레전드 티어 플레이어의 방어팀을 기준으로 캐릭터 편성 수와 사용률을 집계합니다.",
    loading: "통계 데이터를 불러오는 중입니다...",
    league: "리그",
    players: "집계 인원",
    slots: "전체 캐릭터 편성 수",
    characters: "캐릭터 종류 수",
    updated: "최종 업데이트",
    ranking: "캐릭터 순위",
    rankingDescription: "편성 수가 많은 순서로 표시합니다.",
    rank: "순위",
    character: "캐릭터",
    occurrence: "편성 수",
    playerCount: "사용 인원",
    rate: "사용률",
    method: "집계 방법",
    method1:
      "편성 수는 집계된 모든 플레이어의 방어팀에서 사용된 캐릭터의 총 수입니다.",
    method2:
      "한 플레이어가 같은 캐릭터를 여러 번 사용하면 사용한 개수만큼 각각 계산합니다.",
    method3: "사용 인원은 해당 캐릭터를 1개 이상 사용한 플레이어 수입니다.",
    method4:
      "한 플레이어가 같은 캐릭터를 여러 개 사용해도 사용 인원에서는 1명으로 계산합니다.",
    method5: "사용률 = 사용 인원 ÷ 집계 인원",
    method6: "주 집계와 독립 감시 작업이 최신 상태를 확인하고 지연 시 다시 집계합니다.",
    method7: "이 사이트는 비공식 팬 제작 사이트이며 게임 운영사와 관련이 없습니다.",
    method8: "변동은 약 1시간 전, 전일 마감, 전주 일요일 마감 또는 전월 말 마감의 정상 집계와 비교합니다. 마감 기준은 JST 22:00~23:59이며 23시대를 우선하고 필요 시 22시대를 사용합니다.",
    source: "데이터 출처:",
    footer: "비공식 팬 제작 통계 페이지",
    noData: "아직 통계 데이터가 없습니다. GitHub Actions를 실행해 주세요.",
    stale: "마지막 업데이트 후 2일 이상 지났습니다. 통계 처리가 중단되었을 수 있습니다.",
    dataError: "통계 데이터 형식이 올바르지 않습니다.",
    charactersMissing: "캐릭터 목록이 없습니다.",
    playersInvalid: "집계 인원이 올바르지 않습니다.",
    characterInvalid: "캐릭터 데이터가 올바르지 않습니다.",
    imageInvalid: "캐릭터 이미지가 올바르지 않습니다.",
    occurrenceInvalid: "편성 수가 올바르지 않습니다.",
    playerCountInvalid: "사용 인원이 올바르지 않습니다.",
    playerCountTooHigh: "사용 인원이 집계 인원을 초과했습니다.",
    occurrenceTooLow: "편성 수가 사용 인원보다 적습니다.",
    fetchError: "통계 데이터를 가져올 수 없습니다.",
    loadError: "통계 데이터를 불러오지 못했습니다.",
    notCollected: "집계되지 않음",
    unknown: "알 수 없음",
    units: {
      occurrence: "개",
      players: "명",
      characters: "종류",
    },
  },
};

const state = {
  data: null,
  history: null,
  historyPromise: null,
  characters: [],
  language: "ja",
  selectedCharacter: null,
  rangerInfo: new Map(),
  rangerInfoPending: new Set(),
  rangerInfoDeferredRetry: new Set(),
  rangerInfoFailed: new Map(),
  selectedEquipmentType: "WEAPON",
  selectedEquipmentCode: null,
  selectedEquipmentImage: "",
  equipmentCatalog: null,
  equipmentCatalogPromise: null,
  equipmentCatalogFailed: false,
  equipInfo: new Map(),
  equipInfoPending: new Set(),
  equipInfoFailed: new Set(),
  selectedRankPeriod: "day",
  rankingScrollTop: 0,
  suppressCharacterTapUntil: 0,
  isLoading: false,
  lastLoadAttempt: 0,
  lastLoadError: false,
};

const elements = {
  status: document.querySelector("#status-message"),
  summary: document.querySelector("#summary"),
  rankingSection: document.querySelector("#ranking-section"),
  league: document.querySelector("#summary-league"),
  slots: document.querySelector("#summary-slots"),
  updated: document.querySelector("#summary-updated"),
  freshness: document.querySelector("#summary-freshness"),
  health: document.querySelector("#summary-health"),
  body: document.querySelector("#ranking-body"),
  resultCount: document.querySelector("#result-count"),
  sourceLink: document.querySelector("#source-link"),
};

function t(key) {
  return translations[state.language][key];
}

function et(key) {
  return equipmentTranslations[state.language]?.[key] ?? equipmentTranslations.en[key] ?? key;
}

function st(key) {
  const language = STATUS_TEXT[state.language] || STATUS_TEXT.en;
  return language[key];
}

function getLocale() {
  const locales = {
    ja: "ja-JP",
    en: "en-US",
    zh: "zh-TW",
    th: "th-TH",
    id: "id-ID",
    vi: "vi-VN",
    ko: "ko-KR",
  };

  return locales[state.language];
}

function getDisplayTimeZone() {
  const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return browserTimeZone || TIMEZONES[state.language] || "UTC";
}

const numberFormatCache = new Map();
const dateFormatCache = new Map();

function formatInteger(value) {
  const locale = getLocale();
  let fmt = numberFormatCache.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale);
    numberFormatCache.set(locale, fmt);
  }
  return fmt.format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) {
    return t("notCollected");
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return t("unknown");
  }

  const locale = getLocale();
  const timeZone = getDisplayTimeZone();
  const key = `${locale}|${timeZone}`;
  let fmt = dateFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    });
    dateFormatCache.set(key, fmt);
  }
  return fmt.format(date);
}

function formatUnit(value, unit) {
  const formatted = formatInteger(value);
  const suffix = translations[state.language].units[unit];

  return `${formatted}${suffix}`;
}

function translateLeague(value) {
  if (!value) {
    return "-";
  }

  const league = String(value);

  if (league === "レジェンド") {
    const names = {
      ja: "レジェンド",
      en: "Legend",
      zh: "傳奇",
      th: "Legend",
      id: "Legend",
      vi: "Legend",
      ko: "레전드",
    };

    return names[state.language];
  }

  return league;
}

function characterLabel(character) {
  if (!character) {
    return t("unknown");
  }

  const name = typeof character.name === "string" ? character.name.trim() : "";
  if (name && name !== character.unit_code) {
    return name;
  }

  const fallback = characterImageFallback(character);
  if (fallback) {
    return fallback.name;
  }

  if (name) {
    return name;
  }

  return t("unknown");
}

function applyTranslations() {
  const tr = translations[state.language];

  document.documentElement.lang = state.language;
  document.title = tr.title;

  const metaDescription = document.querySelector('meta[name="description"]');
  if (metaDescription) metaDescription.setAttribute("content", tr.description);
  const summary = document.querySelector("#summary");
  if (summary) summary.setAttribute("aria-label", tr.summaryAria);
  const periodSelector = document.querySelector("#rank-period-selector");
  if (periodSelector) periodSelector.setAttribute("aria-label", tr.rankPeriodSelectorAria);
  const periodOptions = document.querySelector("#rank-period-options");
  if (periodOptions) periodOptions.setAttribute("aria-label", tr.rankPeriodOptionsAria);

  setText("#page-title", tr.title);
  setText("#page-description", tr.description);
  setText("#ranking-tap-hint-text", TAP_HINT[state.language] || TAP_HINT.en);
  const sourceStatus =
    SOURCE_STATUS_NOTICE[state.language] || SOURCE_STATUS_NOTICE.en;
  setText("#source-status-title", sourceStatus.title);
  setText("#source-status-message", sourceStatus.message);
  updateSourceStatusNotice();

  setText("#label-league", tr.league);
  setText("#label-slots", tr.slots);
  setText("#label-updated", tr.updated);

  setText("#ranking-title", tr.ranking);
  setText("#ranking-description", tr.rankingDescription);
  renderRankPeriodSelector();

  setText("#ranking-caption", tr.ranking);

  setText("#th-rank", tr.rank);
  setText("#th-character", tr.character);
  setText("#th-occurrence", tr.occurrence);
  setText("#th-players", tr.playerCount);
  setText("#th-rate", tr.rate);

  setText("#method-title", tr.method);

  for (let i = 1; i <= 8; i += 1) {
    setText(`#method-${i}`, tr[`method${i}`]);
  }

  setText("#source-label", tr.source);
  if (elements.sourceLink) {
    const sourceLanguage = state.language === "th" ? "en" : state.language;
    elements.sourceLink.href = `https://rangers.lerico.net/${sourceLanguage}/pvp-tracker`;
  }
  setText("#footer-text", tr.footer);

  document.querySelectorAll("[data-language]").forEach((button) => {
    const active = button.dataset.language === state.language;

    button.classList.toggle("language-active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  if (state.data) {
    renderSummary();
    renderTable();
    updateFreshnessWarning();
  }

  const dialog = document.querySelector("#equipment-dialog");
  if (dialog?.open && state.selectedCharacter) {
    renderEquipment(state.selectedCharacter);
    if (document.querySelector("#equipment-detail-dialog")?.open && state.selectedEquipmentCode) {
      renderEquipmentDetailModal();
    }
  }
}

function sourceStatusNeedsNotice(data) {
  const assets = data?.character_assets;
  const metadata = data?.diagnostics?.character_name_metadata;
  if (!assets || typeof assets.pending_images !== "number") return false;
  return (
    assets.pending_images > 0 ||
    metadata?.translation_fetch_failed === true ||
    Number(metadata?.pending_names || 0) > 0
  );
}

function updateSourceStatusNotice() {
  const notice = document.querySelector("#source-status-notice");
  if (!notice) return;
  // The notice follows the latest verified collection instead of becoming a
  // stale manual flag. Missing optional assets never block the core aggregate.
  notice.hidden = !sourceStatusNeedsNotice(state.data);
}

function setText(selector, value) {
  const element = document.querySelector(selector);
  if (element) {
    element.textContent = value;
  }
}

function setLanguage(language) {
  if (!LANGUAGES.includes(language)) {
    language = "en";
  }

  state.language = language;

  try {
    localStorage.setItem("line-rangers-language", language);
  } catch {
    //
  }

  applyTranslations();
}

function detectLanguage() {
  let saved = null;

  try {
    saved = localStorage.getItem("line-rangers-language");
  } catch {
    saved = null;
  }

  if (LANGUAGES.includes(saved)) {
    return saved;
  }

  const browser = String(navigator.language || "").toLowerCase();

  if (browser.startsWith("ja")) return "ja";
  if (browser.startsWith("zh")) return "zh";
  if (browser.startsWith("th")) return "th";
  return "en";
}

function getFreshnessLevel() {
  if (state.data?.comparison?.source_stale === true) return "sourceStale";
  // Player count alone is not an error state. The collector always targets
  // 200, but any positive structurally valid result is a normal fresh update.
  const updatedTime = new Date(state.data?.updated_at || "").getTime();
  if (Number.isNaN(updatedTime)) return "stale";
  const age = Math.max(0, Date.now() - updatedTime);
  if (age >= STALE_AFTER_MS) return "stale";
  if (age >= DELAYED_AFTER_MS) return "delayed";
  return "healthy";
}

function formatQualitySummary() {
  if (!state.data) return "";
  const text = STATUS_TEXT[state.language] || STATUS_TEXT.en;
  const sampled = formatInteger(state.data.sampled_players);
  const target = formatInteger(state.data.target_players);
  const failures = Number(
    state.data.collection_quality?.detail_fetch_failures ??
      state.data.diagnostics?.detail_fetch_failures?.length ??
      0
  );
  const parts = [
    `${sampled}/${target}${text.coverageSuffix}`,
    `${text.errors}${formatInteger(failures)}`,
  ];
  const fillRate = Number(state.data.collection_quality?.equipment_fill_rate);
  if (Number.isFinite(fillRate)) {
    parts.push(`${text.equipment}${fillRate.toFixed(1)}%`);
  }
  const duration = Number(
    state.data.collection_quality?.collection_duration_seconds
  );
  if (Number.isFinite(duration) && duration > 0) {
    parts.push(
      `${text.duration}${formatInteger(Math.round(duration))}${text.seconds}`
    );
  }
  return parts.join(text.separator);
}

function ensureDataWarning() {
  let banner = document.querySelector("#data-warning");
  if (banner) return banner;

  banner = document.createElement("section");
  banner.id = "data-warning";
  banner.setAttribute("role", "status");

  const message = document.createElement("span");
  message.className = "data-warning-text";
  const refresh = document.createElement("button");
  refresh.type = "button";
  refresh.className = "data-refresh-button";
  refresh.addEventListener("click", () => {
    loadData({ background: Boolean(state.data) });
  });
  banner.append(message, refresh);
  const tapHint = document.querySelector("#ranking-tap-hint");
  if (tapHint) {
    tapHint.insertAdjacentElement("afterend", banner);
  } else {
    elements.summary.insertAdjacentElement("beforebegin", banner);
  }
  return banner;
}

function updateFreshnessWarning() {
  if (!elements.summary || !state.data) return;

  const level = getFreshnessLevel();
  if (elements.freshness) {
    const badgeKey = level === "sourceStale" ? "sourceStaleBadge" : level === "healthy" ? "healthy" : level;
    elements.freshness.textContent = st(badgeKey);
    elements.freshness.className = `freshness-badge freshness-${
      level === "partial" || level === "sourceStale" ? "delayed" : level
    }`;
    elements.freshness.hidden = level === "sourceStale";
  }

  const existing = document.querySelector("#data-warning");
  if (level === "healthy" && !state.lastLoadError) {
    if (existing) existing.hidden = true;
    return;
  }

  const banner = ensureDataWarning();
  const message = banner.querySelector(".data-warning-text");
  const refresh = banner.querySelector(".data-refresh-button");
  banner.className =
    level === "stale"
      ? "message message-error data-warning"
      : "message message-warning data-warning";
  message.textContent = state.lastLoadError
    ? st("refreshError")
    : st(level === "partial" ? "partialMessage" : level);
  refresh.textContent = state.isLoading ? st("refreshing") : st("refresh");
  refresh.disabled = state.isLoading;
  banner.hidden = false;
}

function renderSummary() {
  if (!state.data) return;

  elements.league.textContent = translateLeague(state.data.league);
  elements.slots.textContent = formatUnit(state.data.character_slots, "occurrence");
  elements.updated.textContent = formatDate(state.data.updated_at);
  if (elements.health) {
    elements.health.textContent = formatQualitySummary();
  }
  updateFreshnessWarning();
}

function renderRankPeriodChanges(container, change, options = {}) {
  const alwaysShow = options.alwaysShow === true || options.alwaysShowZero === true;
  const selectedPeriod = String(options.period || "");
  const metric = options.metric || "rank";
  const includePeriodLabel = options.includePeriodLabel !== false;
  const formatOccurrence = options.formatOccurrence || formatCharacterCountChange;
  const periods = change?.periods;
  if (!alwaysShow && (!periods || typeof periods !== "object")) return;

  const periodDefinitions = selectedPeriod
    ? RANK_CHANGE_PERIODS.filter(([key]) => key === selectedPeriod)
    : RANK_CHANGE_PERIODS;
  const comparablePeriods = periodDefinitions
    .map(([key, labelKey]) => ({
      key,
      label: st(labelKey),
      // Do not relabel pre-schema-11 rolling day/week/month values as a
      // calendar close. Until a fixed baseline has been published, show the
      // honest pending state instead of a plausible but incorrect delta.
      value:
        CALENDAR_CLOSE_PERIODS.has(key) &&
        state.data?.comparison?.reference_mode !== CALENDAR_CLOSE_REFERENCE_MODE
          ? null
          : periods?.[key],
    }))
    .filter(({ value }) => alwaysShow || value?.comparable === true);
  if (!alwaysShow && comparablePeriods.length === 0) return;

  const list = document.createElement("span");
  list.className = "rank-period-changes";
  list.setAttribute("aria-label", "period changes");
  comparablePeriods.forEach(({ key, label, value }) => {
    const isComparable = value?.comparable === true;
    const parsedDelta = metric === "occurrence" ? value?.occurrence_count : value?.rank;
    const hasDelta = isComparable && typeof parsedDelta === "number" && Number.isSafeInteger(parsedDelta);
    const delta = hasDelta ? parsedDelta : null;
    const badge = document.createElement("span");
    badge.className =
      !isComparable
        ? "rank-period-change rank-period-pending"
        : !hasDelta
          ? "rank-period-change rank-period-neutral"
          : delta > 0
          ? "rank-period-change rank-period-up"
          : delta < 0
            ? "rank-period-change rank-period-down"
            : "rank-period-change rank-period-neutral";
    // Zero is shown only when it comes from a verified comparable snapshot.
    let movement;
    if (!isComparable) {
      movement = st("rankHistoryPending");
    } else if (!hasDelta) {
      movement = st("rankComparisonInvalid");
    } else if (metric === "occurrence") {
      if (delta > 0) {
        movement = `+${formatOccurrence(delta)}`;
      } else if (delta < 0) {
        movement = `-${formatOccurrence(Math.abs(delta))}`;
      } else {
        movement = "±0";
      }
    } else if (delta > 0) {
      movement = `↑${delta}`;
    } else if (delta < 0) {
      movement = `↓${Math.abs(delta)}`;
    } else {
      movement = "0";
    }
    const visibleLabel = includePeriodLabel ? `${label} ${movement}` : movement;
    const detail = `${label}: ${movement}`;
    badge.textContent = visibleLabel;
    badge.title = detail;
    badge.setAttribute("aria-label", detail);
    list.appendChild(badge);
  });
  container.appendChild(list);
}

function setRankPeriodMenuOpen(isOpen) {
  const trigger = document.querySelector("#rank-period-trigger");
  const options = document.querySelector("#rank-period-options");
  if (!trigger || !options) return;

  const open = Boolean(isOpen);
  trigger.setAttribute("aria-expanded", String(open));
  trigger.classList.toggle("rank-period-open", open);
  options.hidden = !open;
}

function renderRankPeriodSelector() {
  const selectedDefinition = RANK_CHANGE_PERIODS.find(
    ([key]) => key === state.selectedRankPeriod
  );
  const [, selectedLabelKey] = selectedDefinition || RANK_CHANGE_PERIODS[0];
  const selectedLabel = st(selectedLabelKey);

  const current = document.querySelector("#rank-period-current");
  if (current) current.textContent = selectedLabel;

  const comparisonLabel = document.querySelector("#rank-period-comparison-label");
  if (comparisonLabel) comparisonLabel.textContent = st("rankComparison");

  const trigger = document.querySelector("#rank-period-trigger");
  if (trigger) {
    trigger.title = selectedLabel;
    trigger.setAttribute(
      "aria-label",
      `${selectedLabel} ${st("rankComparison")}`
    );
  }

  document.querySelectorAll("[data-rank-period]").forEach((button) => {
    const period = button.dataset.rankPeriod;
    const definition = RANK_CHANGE_PERIODS.find(([key]) => key === period);
    if (!definition) return;

    const [, labelKey] = definition;
    const label = st(labelKey);
    const active = period === state.selectedRankPeriod;
    button.textContent = label;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-selected", String(active));
    button.classList.toggle("rank-period-selected", active);
  });
}

function selectRankPeriod(period) {
  if (!RANK_CHANGE_PERIODS.some(([key]) => key === period)) return;

  state.selectedRankPeriod = period;
  setRankPeriodMenuOpen(false);
  renderRankPeriodSelector();
  renderTable();

  const dialog = document.querySelector("#equipment-dialog");
  if (dialog?.open && state.selectedCharacter) {
    renderEquipment(state.selectedCharacter);
  }
}

function setupRankPeriodSelector() {
  const selector = document.querySelector("#rank-period-selector");
  const trigger = document.querySelector("#rank-period-trigger");
  if (!selector || !trigger || selector.dataset.ready === "true") return;

  trigger.addEventListener("click", () => {
    const isOpen = trigger.getAttribute("aria-expanded") === "true";
    setRankPeriodMenuOpen(!isOpen);
  });

  selector.querySelectorAll("[data-rank-period]").forEach((button) => {
    button.addEventListener("click", () => {
      selectRankPeriod(button.dataset.rankPeriod);
    });
  });

  document.addEventListener("click", (event) => {
    if (!selector.contains(event.target)) {
      setRankPeriodMenuOpen(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && trigger.getAttribute("aria-expanded") === "true") {
      setRankPeriodMenuOpen(false);
      trigger.focus();
    }
  });

  selector.dataset.ready = "true";
}

function renderTable() {
  if (!elements.body) return;

  // Rows are built exclusively with textContent below.  Clearing with the DOM
  // API keeps the rendering path free of HTML parsing for fetched data.
  elements.body.replaceChildren();

  if (!state.characters || state.characters.length === 0) {
    elements.resultCount.textContent = t("noData");
    return;
  }

  const fragment = document.createDocumentFragment();
  const barsToAnimate = [];

  state.characters.forEach((char, index) => {
    const tr = document.createElement("tr");
    const rank = char.rank || index + 1;

    // 順位セル
    const tdRank = document.createElement("td");
    tdRank.className = "rank-cell";
    tdRank.setAttribute("data-rank", rank);
    const rankNumber = document.createElement("span");
    rankNumber.className = "rank-number";
    rankNumber.textContent = rank;
    tdRank.appendChild(rankNumber);

    const change = char.change;
    // Every character reserves the same compact three-line area.  A zero is
    // shown both for an unchanged rank and while a new period baseline is
    // being accumulated, preventing cells from jumping between updates.
    renderRankPeriodChanges(tdRank, change, {
      alwaysShowZero: true,
      period: state.selectedRankPeriod,
      metric: "occurrence",
      includePeriodLabel: false,
    });
    tr.appendChild(tdRank);

    // キャラクターセル
    const tdChar = document.createElement("td");
    tdChar.className = "character-cell";

    const characterButton = document.createElement("button");
    characterButton.type = "button";
    characterButton.className = "character-button";
    characterButton.dataset.unitCode = char.unit_code || "";
    characterButton.setAttribute(
      "aria-label",
      `${characterLabel(char)}: ${et("dialogTitle")}`
    );

    characterButton.appendChild(createCharacterImage(char, {
      className: "character-image",
      alt: RANK_IMAGE_LABEL[state.language](rank),
      loading: index < 8 ? "eager" : "lazy",
    }));
    tdChar.appendChild(characterButton);
    tr.appendChild(tdChar);

    // 編成数
    const tdOccurrence = document.createElement("td");
    tdOccurrence.className = "number-cell";
    tdOccurrence.textContent = formatUnit(char.occurrence_count, "occurrence");
    tr.appendChild(tdOccurrence);

    // 採用人数
    const tdPlayers = document.createElement("td");
    tdPlayers.className = "number-cell";
    tdPlayers.textContent = formatUnit(char.player_count, "players");
    tr.appendChild(tdPlayers);

    // 採用率（プログレスバー）
    const tdRate = document.createElement("td");
    tdRate.className = "rate-cell";

    const rateValue = Number(char.adoption_rate || 0);
    const rateContainer = document.createElement("div");
    rateContainer.style.display = "flex";
    rateContainer.style.alignItems = "center";
    rateContainer.style.gap = "0.75rem";

    const spanVal = document.createElement("span");
    spanVal.className = "rate-value";
    spanVal.textContent = `${rateValue.toFixed(1)}%`;

    const track = document.createElement("div");
    track.className = "rate-track";

    const bar = document.createElement("span");
    bar.className = "rate-bar";
    bar.style.width = "0%";

    track.appendChild(bar);
    rateContainer.appendChild(spanVal);
    rateContainer.appendChild(track);
    tdRate.appendChild(rateContainer);
    tr.appendChild(tdRate);

    barsToAnimate.push({
      element: bar,
      width: Math.min(Math.max(rateValue, 0), 100),
    });

    fragment.appendChild(tr);
  });

  elements.body.appendChild(fragment);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      barsToAnimate.forEach(({ element, width }) => {
        element.style.width = `${width}%`;
      });
    });
  });

  const label = RESULT_COUNT_LABEL[state.language] || RESULT_COUNT_LABEL.en;
  elements.resultCount.textContent = label(formatInteger(state.characters.length));
}

function isSafeInteger(value, minimum, maximum) {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function hasExpectedRate(value, expected, tolerance = 0.11) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value - expected) <= tolerance;
}

function isTrustedRangersAsset(value, expectedPath) {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.origin === TRUSTED_ASSET_ORIGIN &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === expectedPath &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

function isTrustedCharacterImage(value, unitCode) {
  return (
    typeof unitCode === "string" &&
    SAFE_ASSET_CODE.test(unitCode) &&
    isTrustedRangersAsset(value, `/res/${unitCode}/${unitCode}-thum.png`)
  );
}

function isTrustedCachedCharacterImage(value, unitCode) {
  return (
    typeof unitCode === "string" &&
    SAFE_ASSET_CODE.test(unitCode) &&
    value === `./assets/characters/${unitCode}.png`
  );
}

function isTrustedEquipmentImage(value, itemCode) {
  return (
    typeof itemCode === "string" &&
    SAFE_ASSET_CODE.test(itemCode) &&
    isTrustedRangersAsset(value, `/res/gear_icon/${itemCode}_icon.png`)
  );
}

function characterImageFallback(character) {
  const unitCode = character?.unit_code;
  if (typeof unitCode !== "string" || !SAFE_ASSET_CODE.test(unitCode)) {
    return null;
  }
  const fallback = CHARACTER_IMAGE_FALLBACKS[unitCode];
  if (
    !fallback ||
    typeof fallback.name !== "string" ||
    !fallback.name.trim() ||
    !SAFE_LOCAL_CHARACTER_IMAGE.test(fallback.image)
  ) {
    return null;
  }
  return fallback;
}

function createCharacterImage(character, { className, alt, loading = "eager" }) {
  const frame = document.createElement("span");
  frame.className = `${className} character-image-frame`;
  const image = document.createElement("img");
  image.alt = alt;
  image.loading = loading;
  image.decoding = "async";
  image.width = 64;
  image.height = 64;

  const pending = document.createElement("span");
  pending.className = "character-image-pending";
  pending.textContent = CHARACTER_IMAGE_PENDING[state.language] || CHARACTER_IMAGE_PENDING.en;
  pending.setAttribute("role", "img");
  pending.setAttribute("aria-label", `${characterLabel(character)}: ${pending.textContent.replace(/\n/g, " ")}`);
  pending.hidden = true;
  frame.append(image, pending);

  // Images are optional presentation assets, never a collection quality gate.
  // Retry only this validated unit's URL; never guess a different unit/host.
  const trusted = isTrustedCharacterImage(character.image, character.unit_code);
  const cached = isTrustedCachedCharacterImage(
    character.cached_image,
    character.unit_code,
  )
    ? character.cached_image
    : null;
  const cachedVersion = SAFE_CHARACTER_IMAGE_VERSION.test(
    character.cached_image_version,
  )
    ? character.cached_image_version
    : null;
  const cachedSource = cached
    ? cachedVersion
      ? `${cached}?v=${cachedVersion}`
      : cached
    : null;
  const fallback = characterImageFallback(character);
  let canonicalTried = false;
  let cachedRetried = false;
  let retried = false;
  let fallbackTried = false;
  let imageTimeoutId = null;
  let visibilityObserver = null;

  const stopTimerAndObserver = () => {
    if (imageTimeoutId !== null) {
      window.clearTimeout(imageTimeoutId);
      imageTimeoutId = null;
    }
    if (visibilityObserver) {
      visibilityObserver.disconnect();
      visibilityObserver = null;
    }
  };

  const armImageTimeout = () => {
    if (imageTimeoutId !== null) {
      window.clearTimeout(imageTimeoutId);
    }
    imageTimeoutId = window.setTimeout(handleImageFailure, CHARACTER_IMAGE_TIMEOUT_MS);
  };

  const requestImage = (source, { isFallback = false } = {}) => {
    stopTimerAndObserver();
    if (isFallback) {
      image.setAttribute("data-fallback", "true");
    }
    image.src = source;
    // Defer the stall timeout for below-the-fold lazy thumbnails until they enter
    // the viewport so offscreen lazy images do not trigger false eager retries.
    if (image.loading === "lazy" && typeof IntersectionObserver === "function") {
      visibilityObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            if (visibilityObserver) {
              visibilityObserver.disconnect();
              visibilityObserver = null;
            }
            if (!image.complete && image.isConnected !== false) {
              armImageTimeout();
            }
          }
        },
        { rootMargin: "200px" },
      );
      visibilityObserver.observe(image);
    } else {
      // A source request can remain pending instead of emitting an error. Keep
      // the recovery chain bounded so one stalled thumbnail cannot stay blank.
      armImageTimeout();
    }
  };

  function handleImageFailure() {
    stopTimerAndObserver();
    if (image.isConnected === false) return;
    image.hidden = true;
    pending.hidden = false;
    if (cachedSource && !cachedRetried) {
      cachedRetried = true;
      // The failed image is hidden, so a lazy retry may never start.
      image.loading = "eager";
      const separator = cachedSource.includes("?") ? "&" : "?";
      requestImage(
        `${cachedSource}${separator}cache_retry=${Math.floor(Date.now() / AUTO_REFRESH_MS)}`,
      );
      return;
    }
    if (trusted && !canonicalTried) {
      canonicalTried = true;
      image.loading = "eager";
      requestImage(character.image);
      return;
    }
    if (trusted && !retried) {
      retried = true;
      // The source caches even 404s for 12 hours. A shared ten-minute key avoids
      // that stale failure without random cache misses on each table re-render.
      // loadData already re-renders every ten minutes, even if data is unchanged.
      image.loading = "eager"; // A hidden lazy image would defer the retry.
      requestImage(`${character.image}?image_retry=${Math.floor(Date.now() / AUTO_REFRESH_MS)}`);
      return;
    }
    if (fallback && !fallbackTried) {
      fallbackTried = true;
      image.loading = "eager";
      requestImage(fallback.image, { isFallback: true });
    }
  }

  image.addEventListener("error", handleImageFailure);
  image.addEventListener("load", () => {
    stopTimerAndObserver();
    image.hidden = false;
    pending.hidden = true;
  });
  if (cached) {
    requestImage(cachedSource);
  } else if (trusted) {
    canonicalTried = true;
    requestImage(character.image);
  } else if (fallback) {
    fallbackTried = true;
    requestImage(fallback.image, { isFallback: true });
  } else {
    // Defense in depth for callers outside validateData; do not request bad URLs.
    image.hidden = true;
    pending.hidden = false;
  }
  return frame;
}

function validateEquipmentRankings(rankings, character) {
  if (!rankings || typeof rankings !== "object") {
    throw new Error(t("characterInvalid"));
  }

  const categoryTotals = {};
  EQUIPMENT_TYPES.forEach(([type]) => {
    const category = rankings[type];
    if (!category || !Array.isArray(category.items)) {
      throw new Error(t("characterInvalid"));
    }

    const equippedOccurrences = category.equipped_occurrence_count;
    const equippedPlayers = category.equipped_player_count;
    if (
      !isSafeInteger(equippedOccurrences, 0, character.occurrence_count) ||
      !isSafeInteger(equippedPlayers, 0, character.player_count) ||
      equippedPlayers > equippedOccurrences
    ) {
      throw new Error(t("characterInvalid"));
    }

    let itemTotal = 0;
    let previousCount = null;
    let previousRank = 0;
    const itemCodes = new Set();
    category.items.forEach((item, index) => {
      const itemCode = item?.item_code;
      const occurrenceCount = item?.occurrence_count;
      const playerCount = item?.player_count;
      const expectedRank =
        occurrenceCount === previousCount ? previousRank : index + 1;
      if (
        !item ||
        typeof item !== "object" ||
        typeof itemCode !== "string" ||
        !SAFE_ASSET_CODE.test(itemCode) ||
        itemCodes.has(itemCode) ||
        !isTrustedEquipmentImage(item.image, itemCode) ||
        !isSafeInteger(occurrenceCount, 1, equippedOccurrences) ||
        !isSafeInteger(playerCount, 1, equippedPlayers) ||
        occurrenceCount < playerCount ||
        playerCount > character.player_count ||
        !isSafeInteger(item.rank, 1, category.items.length) ||
        item.rank !== expectedRank ||
        !hasExpectedRate(item.adoption_rate, Math.round((playerCount / character.player_count) * 1000) / 10)
      ) {
        throw new Error(t("characterInvalid"));
      }
      itemCodes.add(itemCode);
      itemTotal += occurrenceCount;
      previousCount = occurrenceCount;
      previousRank = expectedRank;
    });

    if (itemTotal !== equippedOccurrences) {
      throw new Error(t("characterInvalid"));
    }
    categoryTotals[type] = equippedOccurrences;
  });
  return categoryTotals;
}

function validateData(data) {
  if (!data || typeof data !== "object") {
    throw new Error(t("dataError"));
  }

  if (!Array.isArray(data.characters)) {
    throw new Error(t("charactersMissing"));
  }

  const sampled = data.sampled_players;
  const target = data.target_players;
  const slots = data.character_slots;
  const updatedAt = Date.parse(String(data.updated_at || ""));
  const isComplete =
    sampled === target &&
    data.complete_target === true &&
    (data.publication_mode === undefined || data.publication_mode === "complete");
  const fallback = data.partial_fallback;
  const lastCompleteAt = Date.parse(String(fallback?.last_complete_updated_at || ""));
  const isPartial =
    data.publication_mode === "partial_after_stale" &&
    sampled < target &&
    data.complete_target === false &&
    Number(fallback?.trigger_after_minutes) === PARTIAL_FALLBACK_AFTER_MINUTES &&
    Number(fallback?.missing_players) === target - sampled &&
    Number.isFinite(lastCompleteAt) &&
    updatedAt - lastCompleteAt >= PARTIAL_FALLBACK_AFTER_MINUTES * 60 * 1000;

  if (
    !isSafeInteger(Number(data.schema_version), 9, 99) ||
    !Number.isFinite(updatedAt) ||
    updatedAt > Date.now() + 10 * 60 * 1000 ||
    !isSafeInteger(sampled, 1, 10_000) ||
    !isSafeInteger(target, 1, 10_000) ||
    target !== PUBLIC_TARGET_PLAYER_COUNT ||
    !(isComplete || isPartial)
  ) {
    throw new Error(t("playersInvalid"));
  }
  if (!isSafeInteger(slots, sampled, sampled * 10) || data.characters.length > slots) {
    throw new Error(t("occurrenceInvalid"));
  }
  const quality = data.collection_quality;
  const collectionDuration = Number(quality?.collection_duration_seconds);
  const detailDuration = Number(quality?.detail_fetch_duration_seconds);
  const equipmentFillRate = Number(quality?.equipment_fill_rate);
  if (
    !quality ||
    !hasExpectedRate(
      quality.sample_coverage,
      Math.round((sampled / target) * 1000) / 10
    ) ||
    Number(quality.detail_fetch_failures) !== 0 ||
    Number(quality.invalid_player_records) !== 0 ||
    !Number.isFinite(collectionDuration) ||
    collectionDuration < 0 ||
    collectionDuration > MAX_COLLECTION_DURATION_SECONDS ||
    !Number.isFinite(detailDuration) ||
    detailDuration < 0 ||
    detailDuration > collectionDuration ||
    !Number.isFinite(equipmentFillRate) ||
    equipmentFillRate <= 0 ||
    equipmentFillRate > 100
  ) {
    throw new Error(t("dataError"));
  }

  let slotTotal = 0;
  let previousCount = null;
  let previousRank = 0;
  const unitCodes = new Set();
  const equipmentTypeTotals = Object.fromEntries(
    EQUIPMENT_TYPES.map(([type]) => [type, 0])
  );

  data.characters.forEach((char, index) => {
    if (!char || typeof char !== "object") {
      throw new Error(t("characterInvalid"));
    }

    if (
      typeof char.unit_code !== "string" ||
      !SAFE_ASSET_CODE.test(char.unit_code) ||
      unitCodes.has(char.unit_code)
    ) {
      throw new Error(t("characterInvalid"));
    }
    unitCodes.add(char.unit_code);

    if (!isTrustedCharacterImage(char.image, char.unit_code)) {
      throw new Error(t("imageInvalid"));
    }
    if (
      char.cached_image !== undefined &&
      !isTrustedCachedCharacterImage(char.cached_image, char.unit_code)
    ) {
      throw new Error(t("imageInvalid"));
    }
    if (
      char.cached_image_version !== undefined &&
      (char.cached_image === undefined ||
        !SAFE_CHARACTER_IMAGE_VERSION.test(char.cached_image_version))
    ) {
      throw new Error(t("imageInvalid"));
    }

    if (
      typeof char.name !== "string" ||
      char.name.trim().length === 0 ||
      char.name.length > 256
    ) {
      throw new Error(t("characterInvalid"));
    }

    const occurrence = char.occurrence_count;

    if (!isSafeInteger(occurrence, 1, slots)) {
      throw new Error(t("occurrenceInvalid"));
    }
    slotTotal += occurrence;

    const players = char.player_count;

    if (!isSafeInteger(players, 1, sampled)) {
      throw new Error(t("playerCountInvalid"));
    }

    if (players > sampled) {
      throw new Error(t("playerCountTooHigh"));
    }

    if (occurrence < players) {
      throw new Error(t("occurrenceTooLow"));
    }

    const expectedRank =
      occurrence === previousCount ? previousRank : index + 1;
    if (!isSafeInteger(char.rank, 1, data.characters.length) || char.rank !== expectedRank) {
      throw new Error(t("characterInvalid"));
    }
    previousCount = occurrence;
    previousRank = expectedRank;

    const expectedRate = Math.round((players / sampled) * 1000) / 10;
    const expectedSlotRate = Math.round((occurrence / slots) * 10_000) / 100;
    if (
      !hasExpectedRate(char.adoption_rate, expectedRate) ||
      !hasExpectedRate(char.slot_rate, expectedSlotRate, 0.011)
    ) {
      throw new Error(t("characterInvalid"));
    }

    const categoryTotals = validateEquipmentRankings(char.equipment_rankings, char);
    EQUIPMENT_TYPES.forEach(([type]) => {
      equipmentTypeTotals[type] += categoryTotals[type];
    });
  });

  const equipmentSlotsCollected = Object.values(equipmentTypeTotals).reduce(
    (total, count) => total + count,
    0
  );
  const equipmentSlotsExpected = slots * EQUIPMENT_TYPES.length;
  const expectedEquipmentFillRate =
    Math.round((equipmentSlotsCollected / equipmentSlotsExpected) * 1000) / 10;

  if (
    slotTotal !== slots ||
    Number(data.unique_characters) !== data.characters.length ||
    Object.values(equipmentTypeTotals).some((count) => count === 0) ||
    quality.equipment_slots_collected !== equipmentSlotsCollected ||
    quality.equipment_slots_expected !== equipmentSlotsExpected ||
    quality.equipment_slots_missing !==
      equipmentSlotsExpected - equipmentSlotsCollected ||
    !hasExpectedRate(equipmentFillRate, expectedEquipmentFillRate)
  ) {
    throw new Error(t("dataError"));
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

async function readJsonWithLimits(response, maximumBytes, failureMessage) {
  const length = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(length) && length > maximumBytes) {
    await response.body?.cancel();
    throw new Error(failureMessage);
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maximumBytes) {
      throw new Error(failureMessage);
    }
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new Error(failureMessage);
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join(""));
  } finally {
    reader.releaseLock();
  }
}

async function fetchJsonWithLimits(path, failureMessage, maximumBytes = MAX_JSON_TEXT_CHARACTERS) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      cache: "no-cache",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(failureMessage);
    }
    return await readJsonWithLimits(response, maximumBytes, failureMessage);
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(failureMessage);
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchVerifiedData() {
  let lastError = null;

  for (const delay of DATA_RETRY_DELAYS_MS) {
    if (delay > 0) {
      await wait(delay);
    }

    try {
      const data = await fetchJsonWithLimits(DATA_PATH, t("fetchError"));
      validateData(data);
      return data;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error(t("loadError"));
}

function validateHistory(history) {
  if (!history || !Array.isArray(history.snapshots)) {
    throw new Error("Invalid history data.");
  }
  if (history.snapshots.length > HISTORY_MAX_SNAPSHOTS) {
    throw new Error("History contains too many snapshots.");
  }

  let previousTimestamp = 0;
  history.snapshots.forEach((snapshot) => {
    const snapshotTimestamp = new Date(snapshot?.updated_at || "").getTime();
    if (
      !snapshot ||
      !Number.isFinite(snapshotTimestamp) ||
      !Array.isArray(snapshot.characters)
    ) {
      throw new Error("Invalid history snapshot.");
    }
    if (snapshotTimestamp <= previousTimestamp) {
      throw new Error("History snapshots are not in chronological order.");
    }
    previousTimestamp = snapshotTimestamp;
    if (
      snapshot.calendar_date !== undefined &&
      (typeof snapshot.calendar_date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.calendar_date))
    ) {
      throw new Error("Invalid history calendar date.");
    }
    if (
      !Number.isSafeInteger(snapshot.sampled_players) ||
      snapshot.sampled_players <= 0 ||
      snapshot.sampled_players > PUBLIC_TARGET_PLAYER_COUNT
    ) {
      throw new Error("Invalid history sample size.");
    }
    const unitCodes = new Set();
    snapshot.characters.forEach((character) => {
      const unitCode = String(character?.unit_code || "");
      const rate = Number(character?.adoption_rate);
      const rank = Number(character?.rank);
      if (
        !unitCode ||
        unitCodes.has(unitCode) ||
        !Number.isFinite(rate) ||
        rate < 0 ||
        rate > 100 ||
        !Number.isInteger(rank) ||
        rank < 1 ||
        !isSafeInteger(character?.occurrence_count, 1, snapshot.sampled_players * 10) ||
        !isSafeInteger(character?.player_count, 1, snapshot.sampled_players) ||
        character.player_count > character.occurrence_count
      ) {
        throw new Error("Invalid character history.");
      }
      unitCodes.add(unitCode);

      const equipmentRankings = character.equipment_rankings;
      if (equipmentRankings !== undefined) {
        if (!equipmentRankings || typeof equipmentRankings !== "object") {
          throw new Error("Invalid equipment history.");
        }
        EQUIPMENT_TYPES.forEach(([equipmentType]) => {
          const category = equipmentRankings[equipmentType];
          const items = category?.items;
          if (!category || !Array.isArray(items)) {
            throw new Error("Invalid equipment history.");
          }
          const itemCodes = new Set();
          items.forEach((item) => {
            const itemCode = String(item?.item_code || "");
            const rank = Number(item?.rank);
            if (
              !itemCode ||
              itemCodes.has(itemCode) ||
              !Number.isInteger(rank) ||
              rank < 1 ||
              !isSafeInteger(item?.occurrence_count, 1, character.occurrence_count)
            ) {
              throw new Error("Invalid equipment history.");
            }
            itemCodes.add(itemCode);
          });
        });
      }
    });
  });

  return history;
}

async function fetchVerifiedHistory() {
  let lastError = null;
  for (const delay of DATA_RETRY_DELAYS_MS) {
    if (delay > 0) await wait(delay);
    try {
      return validateHistory(
        await fetchJsonWithLimits(HISTORY_PATH, "Could not retrieve history.", MAX_HISTORY_JSON_BYTES)
      );
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Could not retrieve history.");
}

function ensureHistoryLoaded() {
  if (state.history) return Promise.resolve(state.history);
  if (state.historyPromise) return state.historyPromise;

  state.historyPromise = fetchVerifiedHistory()
    .then((history) => {
      state.history = history;
      return history;
    })
    .catch((error) => {
      console.warn("Character history is unavailable.", error);
      return null;
    })
    .finally(() => {
      state.historyPromise = null;
    });
  return state.historyPromise;
}

function showInitialLoadError(error) {
  const currentTranslations = translations[state.language];
  const knownMessages = Object.values(currentTranslations).filter(
    (value) => typeof value === "string"
  );
  const message = knownMessages.includes(error?.message)
    ? error.message
    : t("loadError");

  elements.status.textContent = "";
  elements.status.className = "message message-error";
  const text = document.createElement("span");
  text.textContent = message;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "data-refresh-button";
  retry.textContent = st("refresh");
  retry.addEventListener("click", () => loadData());
  elements.status.append(text, retry);
  elements.status.hidden = false;
}

async function loadData({ background = false } = {}) {
  if (state.isLoading) return;

  const keepCurrentView = background && Boolean(state.data);
  const previousUpdatedAt = state.data?.updated_at || null;
  const rankingScrollTop = elements.rankingSection?.scrollTop || 0;
  state.isLoading = true;
  state.lastLoadAttempt = Date.now();

  try {
    if (!keepCurrentView) {
      elements.status.className = "message";
      elements.status.textContent = t("loading");
      elements.status.hidden = false;
      elements.summary.hidden = true;
      elements.rankingSection.hidden = true;
    } else {
      updateFreshnessWarning();
    }

    const data = await fetchVerifiedData();

    const unchanged = keepCurrentView && previousUpdatedAt && previousUpdatedAt === data.updated_at;
    state.lastLoadError = false;
    state.data = data;
    if (unchanged) {
      updateFreshnessWarning();
      return;
    }
    if (previousUpdatedAt !== data.updated_at) {
      state.history = null;
    }
    state.characters = Array.isArray(data.characters) ? data.characters : [];
    if (state.selectedCharacter) {
      state.selectedCharacter =
        state.characters.find(
          (row) => row.unit_code === state.selectedCharacter.unit_code
        ) || null;
    }

    elements.status.hidden = true;
    elements.summary.hidden = false;
    elements.rankingSection.hidden = false;

    applyTranslations();
    setupRankingTapHint();
    setupRankingScrollGuard();
    if (keepCurrentView && elements.rankingSection) {
      requestAnimationFrame(() => {
        elements.rankingSection.scrollTop = rankingScrollTop;
      });
    }
  } catch (error) {
    console.error(error);
    state.lastLoadError = true;
    if (state.data) {
      elements.status.hidden = true;
      elements.summary.hidden = false;
      elements.rankingSection.hidden = false;
      updateFreshnessWarning();
    } else {
      showInitialLoadError(error);
    }
  } finally {
    state.isLoading = false;
    if (state.data) {
      updateFreshnessWarning();
    }
  }
}

function setupRankingTapHint() {
  const hintText = document.querySelector("#ranking-tap-hint-text");
  if (!hintText) return;

  hintText.textContent = TAP_HINT[state.language] || TAP_HINT.en;
}

function setupRankingScrollGuard() {
  const scroller = document.querySelector("#ranking-section");
  if (!scroller || scroller.dataset.scrollGuardReady === "true") return;

  let startX = 0;
  let startY = 0;
  let tracking = false;

  scroller.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") return;
    startX = event.clientX;
    startY = event.clientY;
    tracking = true;
  });

  scroller.addEventListener("pointermove", (event) => {
    if (!tracking) return;
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 8) {
      state.suppressCharacterTapUntil = Date.now() + 350;
      tracking = false;
    }
  });

  scroller.addEventListener("pointerup", () => {
    tracking = false;
  });
  scroller.addEventListener("pointercancel", () => {
    tracking = false;
  });
  scroller.dataset.scrollGuardReady = "true";
}

document.addEventListener("DOMContentLoaded", () => {
  const initialLang = detectLanguage();
  setLanguage(initialLang);
  setupRankPeriodSelector();

  loadData();

  window.setInterval(() => {
    loadData({ background: true });
  }, AUTO_REFRESH_MS);

  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "visible" &&
      Date.now() - state.lastLoadAttempt > 60 * 1000
    ) {
      loadData({ background: true });
    }
  });

  window.addEventListener("online", () => {
    loadData({ background: true });
  });

  document.querySelectorAll("[data-language]").forEach((button) => {
    button.addEventListener("click", () => {
      const lang = button.dataset.language;
      if (lang) {
        setLanguage(lang);
      }
    });
  });
});


function formatCharacterCountChange(value) {
  const count = formatInteger(value);
  if (state.language === "en") {
    return `${count} ${Number(value) === 1 ? "unit" : "units"}`;
  }
  return formatUnit(value, "occurrence");
}

function formatEquipmentCount(value) {
  const count = formatInteger(value);
  if (state.language === "en") {
    return `${count} ${Number(value) === 1 ? "item" : "items"}`;
  }
  return count + et("equipmentUnit");
}

function createEquipmentTab(type, label, isSelected, character) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "equipment-tab";
  button.dataset.equipmentType = type;
  button.setAttribute("role", "tab");
  button.setAttribute("aria-selected", String(isSelected));
  button.textContent = label;
  button.addEventListener("click", () => {
    state.selectedEquipmentType = type;
    state.selectedEquipmentCode = null;
    renderEquipment(character);
  });
  return button;
}

const SAFE_RANGER_UNIT_CODE = /^[A-Za-z0-9_-]{1,80}$/;
const SAFE_EQUIP_CODE = /^eq_[a-z0-9_]{1,80}$/i;
const EQUIP_SKILL_PLUS_MAX_LEVEL = 5;
const EQUIP_SECOND_FALLBACK = { ja: "秒", en: "s", zh: "秒", th: "วินาที" };

function extractEquipmentCode(item) {
  const direct = String(item?.item_code || "").trim();
  if (SAFE_EQUIP_CODE.test(direct)) return direct;
  const img = String(item?.image || "");
  const match = /\/(eq_[a-z0-9_]+)_icon\.png(?:[?#].*)?$/i.exec(img);
  return match && SAFE_EQUIP_CODE.test(match[1]) ? match[1] : "";
}

function equipDetailUrl(itemCode, language = rangerInfoLanguage()) {
  if (!SAFE_EQUIP_CODE.test(String(itemCode || ""))) return "";
  const sourceLang = rangerSourceLanguage(language);
  return `https://rangers.lerico.net/${sourceLang}/equipment/${encodeURIComponent(itemCode)}`;
}

function formatEquipNumericPart(applyType, val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const kind = String(applyType || "");
  if (kind.includes("ADD")) {
    const decimals = Math.abs(n % 1) > 1e-9 ? 1 : 0;
    const rounded = decimals ? Math.round(n * 10) / 10 : Math.round(n);
    const absStr = Math.abs(rounded).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    return { absStr, sign: rounded > 0 ? "+" : rounded < 0 ? "-" : "", unit: "" };
  }
  const decimals = Math.abs(n) >= 1 ? 0 : 1;
  const factor = decimals ? 10 : 1;
  const pct = n * 100;
  const rounded = Math.round((pct + (pct >= 0 ? 1 : -1) * 1e-9) * factor) / factor;
  const absStr = Math.abs(rounded).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return { absStr, sign: rounded > 0 ? "+" : rounded < 0 ? "-" : "", unit: "%" };
}

function formatEquipMaxValue(applyType, minVal, maxVal, unitOverride = "") {
  const targetVal = maxVal !== undefined && maxVal !== null ? maxVal : minVal;
  const part = formatEquipNumericPart(applyType, targetVal);
  if (!part) return "";
  return `${part.sign}${part.absStr}${unitOverride || part.unit}`;
}

function computeSkillPlusMaxValue(minVal, maxVal, step) {
  const baseMax = maxVal !== undefined && maxVal !== null ? Number(maxVal) : Number(minVal);
  const inc = Number(step || 0);
  if (!Number.isFinite(baseMax)) return maxVal ?? minVal;
  return Math.round((baseMax + inc * EQUIP_SKILL_PLUS_MAX_LEVEL) * 1e6) / 1e6;
}

function formatCatalogEquipmentEntry(itemCode, entry, i18n, language) {
  const langKey = i18n && i18n[language] ? language : "en";
  const tr = i18n?.[langKey];
  if (!entry || !tr) return null;
  const sec = tr.second || EQUIP_SECOND_FALLBACK[langKey] || "s";
  const name = (entry.n && (entry.n[langKey] || entry.n.en)) || itemCode;
  const basic = (entry.b || []).map(([reinf, minVal, maxVal]) => ({
    label: (tr.attr && tr.attr[reinf]) || reinf,
    value: formatEquipMaxValue(reinf, minVal, maxVal),
  }));
  const skillPlus = (entry.s || []).map(([key, target, applyType, step, minVal, maxVal]) => {
    const label = (tr.eff && tr.eff[key]) || (tr.sp && tr.sp[key]) || key;
    const unitOverride = target === "SUB" ? sec : "";
    const maxedVal = computeSkillPlusMaxValue(minVal, maxVal, step);
    return {
      label,
      value: formatEquipMaxValue(applyType, minVal, maxedVal, unitOverride),
      step: step ? `SKILL+${EQUIP_SKILL_PLUS_MAX_LEVEL}` : "",
    };
  });
  return {
    itemCode,
    grade: entry.g ?? null,
    name,
    sourceUrl: equipDetailUrl(itemCode, langKey),
    basic,
    skillPlus,
  };
}

function equipInfoEndpoint(itemCode, language = rangerInfoLanguage()) {
  if (!SAFE_EQUIP_CODE.test(String(itemCode || ""))) return "";
  const params = new URLSearchParams({ item: itemCode, lang: language });
  if (typeof window !== "undefined" && window.location?.hostname === "line-rangers-fan.github.io") {
    return `${EQUIP_INFO_WORKER_URL}?${params.toString()}`;
  }
  return `/api/equip-info?${params.toString()}`;
}

function refreshOpenEquipmentDialog() {
  if (
    typeof document !== "undefined" &&
    state.selectedEquipmentCode &&
    document.querySelector("#equipment-detail-dialog")?.open
  ) {
    renderEquipmentDetailModal();
  }
}

async function loadEquipmentCatalog() {
  if (state.equipmentCatalog) return state.equipmentCatalog;
  if (state.equipmentCatalogPromise) return state.equipmentCatalogPromise;
  state.equipmentCatalogPromise = fetchJsonWithLimits(
    EQUIPMENT_EFFECTS_PATH,
    "Equipment catalog unavailable.",
    MAX_EQUIP_EFFECTS_JSON_BYTES
  )
    .then((payload) => {
      if (payload && typeof payload === "object" && payload.items && payload.i18n) {
        state.equipmentCatalog = payload;
        state.equipmentCatalogFailed = false;
        refreshOpenEquipmentDialog();
        return payload;
      }
      throw new Error("Invalid equipment catalog.");
    })
    .catch(() => {
      state.equipmentCatalogFailed = true;
      refreshOpenEquipmentDialog();
      return null;
    })
    .finally(() => {
      state.equipmentCatalogPromise = null;
    });
  return state.equipmentCatalogPromise;
}

async function loadEquipmentFallback(itemCode, language) {
  if (!SAFE_EQUIP_CODE.test(String(itemCode || ""))) return;
  const cacheKey = `${itemCode}:${language}`;
  if (state.equipInfo.has(cacheKey) || state.equipInfoPending.has(cacheKey) || state.equipInfoFailed.has(cacheKey)) {
    return;
  }
  const endpoint = equipInfoEndpoint(itemCode, language);
  if (!endpoint) return;
  state.equipInfoPending.add(cacheKey);
  try {
    const payload = await fetchJsonWithLimits(endpoint, "Equipment effects unavailable.", MAX_RANGER_INFO_JSON_BYTES);
    if (payload && payload.itemCode === itemCode && Array.isArray(payload.basic) && Array.isArray(payload.skillPlus)) {
      state.equipInfo.set(cacheKey, payload);
    } else {
      state.equipInfoFailed.add(cacheKey);
    }
  } catch {
    state.equipInfoFailed.add(cacheKey);
  } finally {
    state.equipInfoPending.delete(cacheKey);
    refreshOpenEquipmentDialog();
  }
}

function resolveEquipmentEffects(itemCode, language = rangerInfoLanguage()) {
  if (!SAFE_EQUIP_CODE.test(String(itemCode || ""))) {
    return { status: "unavailable", data: null };
  }
  const entry = state.equipmentCatalog?.items?.[itemCode];
  if (entry) {
    const data = formatCatalogEquipmentEntry(itemCode, entry, state.equipmentCatalog.i18n, language);
    if (data) return { status: "ready", data };
  }
  if (!state.equipmentCatalog && !state.equipmentCatalogFailed) {
    void loadEquipmentCatalog();
    return { status: "loading", data: null };
  }
  const cacheKey = `${itemCode}:${language}`;
  if (state.equipInfo.has(cacheKey)) {
    return { status: "ready", data: state.equipInfo.get(cacheKey) };
  }
  if (!state.equipInfoFailed.has(cacheKey)) {
    void loadEquipmentFallback(itemCode, language);
    return { status: "loading", data: null };
  }
  return { status: "unavailable", data: null };
}

function createEquipmentEffectSection(headingText, rows, { isSkillPlus = false } = {}) {
  const section = document.createElement("section");
  section.className = "equipment-effect-section";
  const heading = document.createElement("h4");
  heading.textContent = headingText;
  section.appendChild(heading);

  if (!Array.isArray(rows) || rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "equipment-effect-empty";
    empty.textContent = et("noneEffect");
    section.appendChild(empty);
    return section;
  }

  const list = document.createElement("ul");
  list.className = "equipment-effect-list";
  rows.forEach((effect) => {
    const li = document.createElement("li");
    li.className = "equipment-effect-item";
    const label = document.createElement("span");
    label.className = "equipment-effect-label";
    label.textContent = effect.label;
    const value = document.createElement("span");
    value.className = "equipment-effect-value";
    value.append(document.createTextNode(effect.value || ""));
    if (isSkillPlus && effect.step) {
      const stepEl = document.createElement("small");
      stepEl.className = "equipment-effect-step";
      stepEl.textContent = ` (${effect.step})`;
      value.appendChild(stepEl);
    }
    li.append(label, value);
    list.appendChild(li);
  });
  section.appendChild(list);
  return section;
}

function ensureEquipmentDetailDialog() {
  if (typeof document === "undefined") return null;
  let detailDialog = document.querySelector("#equipment-detail-dialog");
  if (!detailDialog) {
    detailDialog = document.createElement("dialog");
    detailDialog.id = "equipment-detail-dialog";
    detailDialog.className = "equipment-detail-dialog";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.id = "equipment-detail-close";
    closeBtn.className = "equipment-close";
    closeBtn.setAttribute("aria-label", et("close"));
    closeBtn.textContent = "×";
    const content = document.createElement("div");
    content.id = "equipment-detail-content";
    detailDialog.append(closeBtn, content);
    detailDialog.addEventListener("close", clearEquipmentDetailState);
    document.body?.appendChild(detailDialog);
  }
  return detailDialog;
}

function updateSelectedEquipmentHighlight() {
  if (typeof document === "undefined") return;
  const dialog = document.querySelector("#equipment-dialog");
  if (!dialog || typeof dialog.querySelectorAll !== "function") return;
  dialog.querySelectorAll("tr.equipment-row[data-equip-code]").forEach((row) => {
    const selected = Boolean(state.selectedEquipmentCode) && row.dataset.equipCode === state.selectedEquipmentCode;
    row.classList.toggle("is-selected", selected);
  });
  dialog.querySelectorAll(".equipment-item-button[data-equip-code]").forEach((btn) => {
    const selected = Boolean(state.selectedEquipmentCode) && btn.dataset.equipCode === state.selectedEquipmentCode;
    btn.setAttribute("aria-expanded", String(selected));
  });
}

function clearEquipmentDetailState() {
  state.selectedEquipmentCode = null;
  state.selectedEquipmentImage = "";
  updateSelectedEquipmentHighlight();
}

function closeEquipmentDetailModal() {
  if (typeof document !== "undefined") {
    const detailDialog = document.querySelector("#equipment-detail-dialog");
    if (detailDialog?.open) {
      detailDialog.close();
      return;
    }
  }
  clearEquipmentDetailState();
}

function renderEquipmentDetailModal() {
  if (typeof document === "undefined") return;
  const detailDialog = ensureEquipmentDetailDialog();
  if (!detailDialog) return;
  const equipCode = state.selectedEquipmentCode;
  if (!equipCode) {
    if (detailDialog.open) detailDialog.close();
    return;
  }

  const closeBtn = document.querySelector("#equipment-detail-close");
  if (closeBtn) {
    closeBtn.setAttribute("aria-label", et("close"));
  }
  const detailContent = document.querySelector("#equipment-detail-content");
  if (!detailContent) return;
  detailContent.textContent = "";

  const language = rangerInfoLanguage();
  const { status, data } = resolveEquipmentEffects(equipCode, language);
  const href = equipDetailUrl(equipCode, language);

  const header = document.createElement("div");
  header.className = "equipment-effect-header";
  if (state.selectedEquipmentImage) {
    const thumb = document.createElement("img");
    thumb.className = "equipment-image equipment-detail-thumb";
    thumb.src = state.selectedEquipmentImage;
    thumb.alt = data?.name || et("equipment");
    thumb.width = 40;
    thumb.height = 40;
    header.appendChild(thumb);
  }

  const titleWrap = document.createElement("div");
  titleWrap.className = "equipment-effect-title-wrap";
  if (data?.grade) {
    const grade = document.createElement("span");
    grade.className = "equipment-effect-grade";
    grade.textContent = `★${data.grade}`;
    titleWrap.appendChild(grade);
  }
  const link = document.createElement("a");
  link.className = "equipment-effect-link";
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = `${data?.name || equipCode} ↗`;
  titleWrap.appendChild(link);
  header.appendChild(titleWrap);
  detailContent.appendChild(header);

  if (status === "loading") {
    const loading = document.createElement("p");
    loading.className = "equipment-effect-status";
    loading.textContent = et("equipLoading");
    detailContent.appendChild(loading);
  } else if (status === "unavailable" || !data) {
    const unavailable = document.createElement("p");
    unavailable.className = "equipment-effect-status";
    unavailable.textContent = et("equipUnavailable");
    detailContent.appendChild(unavailable);
  } else {
    const sections = document.createElement("div");
    sections.className = "equipment-effect-sections";
    sections.append(
      createEquipmentEffectSection(et("basicEffect"), data.basic),
      createEquipmentEffectSection(et("skillPlus"), data.skillPlus, { isSkillPlus: true })
    );
    detailContent.appendChild(sections);
  }

  if (!detailDialog.open && typeof detailDialog.showModal === "function") {
    detailDialog.showModal();
  }
}

function rangerInfoLanguage() {
  return LANGUAGES.includes(state.language) ? state.language : "en";
}

function rangerInfoCacheKey(unitCode, language = rangerInfoLanguage()) {
  return `${language}:${unitCode}`;
}

function rangerSourceLanguage(language = rangerInfoLanguage()) {
  return language === "th" ? "en" : language;
}

function rangerDetailUrl(character) {
  const unitCode = String(character?.unit_code || "");
  if (!SAFE_RANGER_UNIT_CODE.test(unitCode)) return "";
  const language = rangerSourceLanguage();
  return `https://rangers.lerico.net/${language}/ranger/${encodeURIComponent(unitCode)}`;
}

function isTrustedSkillIconUrl(value) {
  if (typeof value !== "string" || value.length > 320) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "rangers.lerico.net" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      url.pathname.startsWith("/res/skill_icon/") &&
      url.pathname.length > "/res/skill_icon/".length
    );
  } catch {
    return false;
  }
}

function createSkillIcon(skill) {
  const visual = document.createElement("div");
  visual.className = "equipment-skill-visual";

  const fallback = document.createElement("span");
  fallback.className = "equipment-skill-image-fallback";
  fallback.textContent = "SKILL";
  fallback.setAttribute("aria-hidden", "true");
  visual.appendChild(fallback);

  if (!isTrustedSkillIconUrl(skill?.iconUrl)) return visual;

  const image = document.createElement("img");
  image.className = "equipment-skill-image";
  image.src = skill.iconUrl;
  image.alt = skill.name || et("skillInfo");
  image.loading = "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("load", () => {
    visual.classList.add("has-image");
  }, { once: true });
  image.addEventListener("error", () => {
    image.remove();
    visual.classList.remove("has-image");
  }, { once: true });
  visual.prepend(image);
  return visual;
}

function rangerInfoEndpoint(character, language = rangerInfoLanguage()) {
  const unitCode = String(character?.unit_code || "");
  if (!SAFE_RANGER_UNIT_CODE.test(unitCode)) return "";
  const params = new URLSearchParams({
    unit: unitCode,
    lang: language,
    schema: RANGER_INFO_SCHEMA_VERSION,
  });
  if (window.location.hostname === "line-rangers-fan.github.io") {
    return `${RANGER_INFO_WORKER_URL}?${params.toString()}`;
  }
  return `/api/ranger-info?${params.toString()}`;
}

function isValidRangerInfo(payload, unitCode, language) {
  if (!payload || typeof payload !== "object" || payload.unitCode !== unitCode) return false;
  if (payload.language !== language) return false;
  if (typeof payload.name !== "string" || payload.name.trim().length < 1 || payload.name.length > 180) return false;
  if (typeof payload.sourceUrl !== "string" || payload.sourceUrl !== `https://rangers.lerico.net/${rangerSourceLanguage(language)}/ranger/${encodeURIComponent(unitCode)}`) return false;
  if (!Array.isArray(payload.skills) || payload.skills.length < 1 || payload.skills.length > 3) return false;
  return payload.skills.every((skill) =>
    skill &&
    typeof skill === "object" &&
    typeof skill.name === "string" &&
    skill.name.trim().length > 0 &&
    skill.name.length <= 120 &&
    typeof skill.description === "string" &&
    skill.description.length <= 500 &&
    Array.isArray(skill.effects) &&
    skill.effects.length <= 12 &&
    skill.effects.every((effect) => typeof effect === "string" && effect.length > 0 && effect.length <= 220) &&
    (skill.iconUrl === null || isTrustedSkillIconUrl(skill.iconUrl))
  );
}

function rangerInfoRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function rangerInfoRetryableError(error) {
  return (
    error?.retryable === true ||
    error?.name === "TimeoutError" ||
    error?.name === "AbortError" ||
    error instanceof TypeError
  );
}

async function fetchRangerInfoPayload(endpoint, unitCode, language) {
  let lastError = null;
  for (let attempt = 0; attempt < RANGER_INFO_RETRY_DELAYS_MS.length; attempt += 1) {
    const delay = RANGER_INFO_RETRY_DELAYS_MS[attempt];
    if (delay > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), RANGER_INFO_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = new Error("Ranger skill information is unavailable.");
        error.retryable = rangerInfoRetryableStatus(response.status);
        throw error;
      }
      const payload = await readJsonWithLimits(
        response, MAX_RANGER_INFO_JSON_BYTES, "Invalid Ranger skill information."
      );
      if (!isValidRangerInfo(payload, unitCode, language)) {
        const error = new Error("Invalid Ranger skill information.");
        error.retryable = false;
        throw error;
      }
      return payload;
    } catch (error) {
      lastError = error;
      if (
        !rangerInfoRetryableError(error) ||
        attempt === RANGER_INFO_RETRY_DELAYS_MS.length - 1
      ) {
        throw error;
      }
    } finally {
      window.clearTimeout(timeoutId);
    }
  }
  throw lastError || new Error("Ranger skill information is unavailable.");
}

async function loadRangerInfo(character, { finalAttempt = false } = {}) {
  const unitCode = String(character?.unit_code || "");
  if (!SAFE_RANGER_UNIT_CODE.test(unitCode)) return;

  const language = rangerInfoLanguage();
  const cacheKey = rangerInfoCacheKey(unitCode, language);
  const failedAt = state.rangerInfoFailed.get(cacheKey);
  if (failedAt && Date.now() - failedAt < RANGER_INFO_RETRY_COOLDOWN_MS) {
    return;
  }
  if (failedAt) state.rangerInfoFailed.delete(cacheKey);
  if (
    state.rangerInfo.has(cacheKey) ||
    state.rangerInfoPending.has(cacheKey) ||
    (!finalAttempt && state.rangerInfoDeferredRetry.has(cacheKey))
  ) {
    return;
  }

  const endpoint = rangerInfoEndpoint(character, language);
  if (!endpoint) return;

  state.rangerInfoPending.add(cacheKey);
  try {
    const payload = await fetchRangerInfoPayload(endpoint, unitCode, language);
    state.rangerInfo.set(cacheKey, payload);
    state.rangerInfoFailed.delete(cacheKey);
    state.rangerInfoDeferredRetry.delete(cacheKey);
  } catch (error) {
    console.warn("Ranger skill information is unavailable.", error);
    if (!finalAttempt && rangerInfoRetryableError(error)) {
      state.rangerInfoDeferredRetry.add(cacheKey);
      window.setTimeout(() => {
        state.rangerInfoDeferredRetry.delete(cacheKey);
        if (state.rangerInfo.has(cacheKey)) return;
        void loadRangerInfo(character, { finalAttempt: true });
      }, RANGER_INFO_DEFERRED_RETRY_MS);
    } else {
      state.rangerInfoFailed.set(cacheKey, Date.now());
    }
  } finally {
    state.rangerInfoPending.delete(cacheKey);
    if (
      state.selectedCharacter?.unit_code === unitCode &&
      document.querySelector("#equipment-dialog")?.open
    ) {
      refreshCharacterSkillSummary();
    }
  }
}

function refreshCharacterSkillSummary() {
  if (typeof document === "undefined" || !state.selectedCharacter) return;
  const dialog = document.querySelector("#equipment-dialog");
  const existingSummary =
    typeof dialog?.querySelector === "function"
      ? dialog.querySelector(".equipment-character-summary")
      : null;
  if (dialog?.open && existingSummary && typeof existingSummary.replaceWith === "function") {
    existingSummary.replaceWith(renderCharacterSkillSummary(state.selectedCharacter));
    return;
  }
  renderEquipment(state.selectedCharacter);
}

function toggleEquipmentSelection(equipCode, imageSrc = "") {
  if (!SAFE_EQUIP_CODE.test(String(equipCode || "")) || !state.selectedCharacter) return;
  if (
    state.selectedEquipmentCode === equipCode &&
    typeof document !== "undefined" &&
    document.querySelector("#equipment-detail-dialog")?.open
  ) {
    closeEquipmentDetailModal();
    return;
  }
  state.selectedEquipmentCode = equipCode;
  state.selectedEquipmentImage = imageSrc || "";
  updateSelectedEquipmentHighlight();
  renderEquipmentDetailModal();
}

function renderCharacterSkillSummary(character) {
  const summary = document.createElement("div");
  summary.className = "equipment-summary equipment-character-summary";

  const characterImage = createCharacterImage(character, {
    className: "equipment-character-image",
    alt: characterLabel(character),
  });
  summary.appendChild(characterImage);

  const details = document.createElement("div");
  details.className = "equipment-character-details";

  const unitCode = String(character?.unit_code || "");
  const cacheKey = rangerInfoCacheKey(unitCode);
  const info = state.rangerInfo.get(cacheKey);
  const displayName = info?.name || characterLabel(character);
  const detailUrl = rangerDetailUrl(character);
  const name = document.createElement(detailUrl ? "a" : "strong");
  name.className = "equipment-character-name";
  name.textContent = displayName;
  if (detailUrl) {
    name.href = detailUrl;
    name.rel = "external";
    name.title = et("characterDetailHint");
    name.setAttribute("aria-label", `${displayName} — ${et("characterDetailHint")}`);
  }
  details.appendChild(name);

  const skillTitle = document.createElement("h3");
  skillTitle.className = "equipment-skill-title";
  skillTitle.textContent = et("skillInfo");
  details.appendChild(skillTitle);

  if (info?.skills?.length) {
    const list = document.createElement("div");
    list.className = "equipment-skill-list";
    info.skills.forEach((skill) => {
      const item = document.createElement("article");
      item.className = "equipment-skill-item";
      item.dataset.hasEffects = String(skill.effects.length > 0);

      const body = document.createElement("div");
      body.className = "equipment-skill-body";

      const header = document.createElement("div");
      header.className = "equipment-skill-header";
      header.appendChild(createSkillIcon(skill));

      const skillName = document.createElement("strong");
      skillName.className = "equipment-skill-name";
      skillName.textContent = skill.name;
      header.appendChild(skillName);
      body.appendChild(header);

      if (skill.description) {
        const description = document.createElement("p");
        description.className = "equipment-skill-description";
        description.textContent = skill.description;
        body.appendChild(description);
      }

      if (skill.effects.length) {
        const effects = document.createElement("div");
        effects.className = "equipment-skill-effects";

        const effectsLabel = document.createElement("span");
        effectsLabel.className = "equipment-skill-effects-label";
        effectsLabel.textContent = et("skillEffects");
        effects.appendChild(effectsLabel);

        const effectList = document.createElement("ul");
        skill.effects.forEach((effect) => {
          const row = document.createElement("li");
          row.textContent = effect;
          effectList.appendChild(row);
        });
        effects.appendChild(effectList);
        body.appendChild(effects);
      }

      item.appendChild(body);
      list.appendChild(item);
    });
    details.appendChild(list);
  } else {
    const status = document.createElement("p");
    status.className = "equipment-skill-status";
    status.textContent = state.rangerInfoFailed.has(cacheKey)
      ? et("skillUnavailable")
      : et("skillLoading");
    details.appendChild(status);
  }

  summary.appendChild(details);
  return summary;
}

function renderEquipment(character) {
  const dialog = document.querySelector("#equipment-dialog");
  const title = document.querySelector("#equipment-title");
  const content = document.querySelector("#equipment-content");
  const closeButton = document.querySelector("#equipment-close");
  if (!dialog || !title || !content || !character) return;

  const rankings = character.equipment_rankings;
  if (!rankings || typeof rankings !== "object") return;

  const wasSameCharacter = state.selectedCharacter?.unit_code === character.unit_code;
  const prevScrollTop = wasSameCharacter ? dialog.scrollTop : 0;
  if (!wasSameCharacter) {
    state.selectedEquipmentCode = null;
  }
  state.selectedCharacter = character;
  if (!rankings[state.selectedEquipmentType]) {
    state.selectedEquipmentType = "WEAPON";
  }

  title.textContent = et("dialogTitle");
  if (closeButton) {
    closeButton.setAttribute("aria-label", et("close"));
  }
  content.textContent = "";

  content.appendChild(renderCharacterSkillSummary(character));
  void loadRangerInfo(character);
  void loadEquipmentCatalog();

  const tabList = document.createElement("div");
  tabList.className = "equipment-tabs";
  tabList.setAttribute("role", "tablist");
  EQUIPMENT_TYPES.forEach(([type, labelKey]) => {
    tabList.appendChild(
      createEquipmentTab(
        type,
        et(labelKey),
        type === state.selectedEquipmentType,
        character
      )
    );
  });
  content.appendChild(tabList);

  const category = rankings[state.selectedEquipmentType];
  const items = Array.isArray(category.items) ? category.items : [];

  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "equipment-empty";
    empty.textContent = et("noEquipment");
    content.appendChild(empty);
  } else {
    const tapHint = document.createElement("p");
    tapHint.className = "equipment-tap-hint";
    tapHint.textContent = et("equipmentTapHint");
    content.appendChild(tapHint);

    const wrapper = document.createElement("div");
    wrapper.className = "equipment-table-wrapper";
    const table = document.createElement("table");
    table.className = "equipment-table";

    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    [t("rank"), et("equipment"), et("equipmentCount"), et("equipmentPlayers"), et("rate")].forEach(
      (text) => {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = text;
        headRow.appendChild(cell);
      }
    );
    head.appendChild(headRow);

    const body = document.createElement("tbody");
    items.forEach((item) => {
      const row = document.createElement("tr");

      const rank = document.createElement("td");
      rank.className = "rank-cell equipment-rank-cell";
      rank.dataset.rank = String(item.rank || "");
      const rankNumber = document.createElement("span");
      rankNumber.className = "rank-number";
      rankNumber.textContent = String(item.rank || "-");
      rank.appendChild(rankNumber);
      // Equipment rows use the same compact day/week/month count-change badges
      // as the character table. A neutral 0 is shown only after a valid
      // comparison; unavailable history is labelled rather than fabricated.
      renderRankPeriodChanges(rank, item.change, {
        alwaysShow: true,
        period: state.selectedRankPeriod,
        metric: "occurrence",
        formatOccurrence: formatEquipmentCount,
      });

      const equipCode = extractEquipmentCode(item);
      const isSelected = Boolean(equipCode) && state.selectedEquipmentCode === equipCode;
      const catalogEntry = equipCode ? state.equipmentCatalog?.items?.[equipCode] : null;
      const equipName = catalogEntry?.n?.[rangerInfoLanguage()] || catalogEntry?.n?.en || "";

      const itemCell = document.createElement("td");
      itemCell.className = "equipment-icon-cell";
      const image = document.createElement("img");
      image.className = "equipment-image";
      image.src = item.image || "";
      image.alt = equipName || et("equipment");
      image.loading = "lazy";
      image.decoding = "async";
      image.width = 36;
      image.height = 36;
      if (equipCode) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "equipment-item-button";
        button.dataset.equipCode = equipCode;
        button.setAttribute("aria-expanded", String(isSelected));
        button.setAttribute("aria-label", equipName ? `${equipName} - ${et("basicEffect")}` : et("equipment"));
        button.appendChild(image);
        itemCell.appendChild(button);
      } else {
        itemCell.append(image);
      }

      const count = document.createElement("td");
      count.className = "number-cell";
      count.textContent = formatEquipmentCount(item.occurrence_count);

      const players = document.createElement("td");
      players.className = "number-cell";
      players.textContent = formatUnit(item.player_count, "players");

      const rate = document.createElement("td");
      rate.className = "number-cell";
      rate.textContent = Number(item.adoption_rate || 0).toFixed(1) + "%";

      row.append(rank, itemCell, count, players, rate);
      if (equipCode) {
        row.className = isSelected ? "equipment-row is-interactive is-selected" : "equipment-row is-interactive";
        row.dataset.equipCode = equipCode;
      }
      body.appendChild(row);
    });

    table.append(head, body);
    wrapper.appendChild(table);
    content.appendChild(wrapper);
  }

  if (!dialog.open) {
    dialog.showModal();
  }
  if (wasSameCharacter && prevScrollTop > 0) {
    dialog.scrollTop = prevScrollTop;
  }
}

function rememberRankingPosition() {
  state.rankingScrollTop = typeof window !== "undefined" ? window.scrollY || 0 : 0;
}

function restoreRankingPosition() {
  state.selectedCharacter = null;
  state.selectedEquipmentCode = null;
  state.selectedEquipmentImage = "";
  if (typeof document !== "undefined") {
    const detailDialog = document.querySelector("#equipment-detail-dialog");
    if (detailDialog?.open) detailDialog.close();
  }
  if (typeof window === "undefined" || typeof window.scrollTo !== "function") return;
  const targetY = state.rankingScrollTop || 0;
  requestAnimationFrame(() => {
    window.scrollTo(0, targetY);
  });
}

document.addEventListener("click", (event) => {
  const detailDialog = document.querySelector("#equipment-detail-dialog");
  if (
    detailDialog?.open &&
    (event.target?.matches?.("#equipment-detail-close") || event.target === detailDialog)
  ) {
    closeEquipmentDetailModal();
    return;
  }

  const equipTrigger = event.target?.closest?.(
    "#equipment-dialog .equipment-item-button[data-equip-code], #equipment-dialog tr.equipment-row[data-equip-code]"
  );
  if (equipTrigger && !event.target?.closest?.("a")) {
    const row = equipTrigger.closest?.("tr.equipment-row[data-equip-code]") || equipTrigger;
    const imgSrc = row?.querySelector?.(".equipment-image")?.src || equipTrigger.querySelector?.("img")?.src || "";
    toggleEquipmentSelection(equipTrigger.dataset.equipCode, imgSrc);
    return;
  }

  const characterButton = event.target.closest(".character-button");
  if (characterButton) {
    if (Date.now() < state.suppressCharacterTapUntil) {
      event.preventDefault();
      return;
    }
    const unitCode = characterButton.dataset.unitCode;
    const character = state.characters.find((item) => item.unit_code === unitCode);
    if (character) {
      rememberRankingPosition();
      renderEquipment(character);
    }
    return;
  }

  const dialog = document.querySelector("#equipment-dialog");
  if (
    event.target.matches("#equipment-close") ||
    (dialog?.open && event.target === dialog)
  ) {
    dialog.close();
  }
});

document.addEventListener("DOMContentLoaded", () => {
  const dialog = document.querySelector("#equipment-dialog");
  dialog?.addEventListener("close", restoreRankingPosition);
  const detailDialog = document.querySelector("#equipment-detail-dialog");
  detailDialog?.addEventListener("close", clearEquipmentDetailState);
});
