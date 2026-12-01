# 新キャラ情報掲示板 バックエンド＆自動更新構成

パスワードが不明となった旧 `copy-LINE-` / 旧 Worker に依存せず、このリポジトリ単体で動作・毎月自動更新できるように再構築しています。

## 特徴
- **2026年9月・10月の既存データを完全継承**: `docs/data/community_archive_seed.json` および `docs/boards/seed-media/` に過去の投稿・返信・投票数・画像/動画を保持。
- **毎月自動更新（11月・12月以降も停止しない）**: `scripts/update_community_characters.py` が LINE 公式お知らせ (`notice2.line.me`) と Lerico 図鑑 (`rangers.lerico.net`) と PvP 集計 (`docs/data/character_usage.json`) から新キャラ・スキル・4言語名を自動抽出し、`docs/data/community_characters.json` と `docs/data/community_ranger_details.json` を更新します。
- **デュアル実行構成**:
  - **GitHub Pages (`docs/boards/`)**: バックエンド未接続でも全月のキャラ・スキル・過去ログを表示（閲覧モード）。
  - **ローカル Node.js + SQLite (`community/server/`)**: Node.js 22.5+ 標準の `node:sqlite` で即起動し、投稿・投票・返信・画像(12MB)/動画(200MB)・オーナー管理がそのまま動作。
  - **Cloudflare Workers + D1 + R2 (`community/worker/`)**: 新しい Cloudflare アカウントへワンコマンドで公開可能。

## ローカル起動

```sh
cd community
npm start
```

起動URL:
- ランキングトップ: http://127.0.0.1:8787/line-rangers-pvp/
- 新キャラ掲示板: http://127.0.0.1:8787/line-rangers-pvp/boards/
- ローカル用オーナーコードは初回起動時に `community/data/owner-passcode.local.txt` へ自動生成されます。

## 新キャラ情報の即時手動更新

```sh
python scripts/update_community_characters.py
```

## 新しい Cloudflare Workers + D1 + R2 への公開手順

```sh
cd community
npx wrangler login
npx wrangler d1 create line-rangers-pvp-community-db
npx wrangler r2 bucket create line-rangers-pvp-community-media
# 1. 表示された database_id を community/worker/wrangler.toml に記入
# 2. 任意の秘密鍵とオーナーコードを設定
npx wrangler secret put BOARD_ANON_COOKIE_SECRET --config worker/wrangler.toml
npx wrangler secret put BOARD_OWNER_ACCESS_TOKEN --config worker/wrangler.toml
# 3. テーブル作成・過去ログ投入・デプロイ
npm run seed:sql
npx wrangler d1 migrations apply line-rangers-pvp-community-db --remote --config worker/wrangler.toml
npx wrangler d1 execute line-rangers-pvp-community-db --remote --file=worker/migrations/0002_seed_archive.sql --config worker/wrangler.toml
npx wrangler deploy --config worker/wrangler.toml
```

デプロイ完了後、表示された `https://line-rangers-pvp-community-v2.<your-subdomain>.workers.dev` を `docs/data/community_config.json` の `apiBaseUrl` に設定すると、GitHub Pages からリアルタイム投稿・投票が有効になります。
