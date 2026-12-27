# Code Security Modernization IaC

AWS Continuum(code vulnerabilities)と AWS Transform continuous modernization を、小さく試すための AWS 側の土台です。
CDK(TypeScript)で書きます。

いまは、デプロイしません。CI は、AWS に接続せず、テンプレートの検査と AWS Emulator への投入だけを行います。

## 作るもの

| スタック | 中身 |
| --- | --- |
| `CostGuardStack` | 月額の予算と、実績の 50%、80%、100%、見込みの 100% の通知。従量課金の歯止めにする |
| `TransformScheduleRoleStack` | Transform のスケジュールが引き受ける実行ロール([公式の手順](https://docs.aws.amazon.com/transform/latest/userguide/ct-working-with.html)) |

Continuum の環境と連携、Transform のソースと分析は、CloudFormation のリソースが見つからなかったので、このリポジトリでは作りません。
GitHub App のインストールと認可も、ブラウザで行う手動の作業です。
手順は [docs/手動作業の手順.md](docs/手動作業の手順.md) にあります。
デプロイの手順は [docs/デプロイの手順.md](docs/デプロイの手順.md) にあります。

## 使い方

必要な道具は、Node.js 26 と Corepack(`.tool-versions` の版)です。AWS Emulator のテストには Docker も要ります。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm run format:check
pnpm run lint
pnpm run typecheck
pnpm test                # テンプレートの検査(Docker は使わない)
pnpm run test:emulator   # AWS Emulator に入れて確かめる(Docker を使う)
pnpm run synth -c monthlyBudgetUsd=50 -c budgetNotificationEmail=dev@example.com   # cdk-nag を通す
```

月額の上限と通知先は、`-c` で渡します。既定値は持たせず、渡さないと止まります。

## CI の検査

| 検査 | 道具 |
| --- | --- |
| フォーマット | Prettier |
| リント、型 | ESLint(typescript-eslint の strictTypeChecked)、tsc |
| Markdown | markdownlint-cli2 |
| 単体テスト | Vitest。カバレッジのしきい値は `vitest.config.ts` |
| AWS Emulator | テンプレートを CloudFormation で入れ、IAM と Budgets の API で中身を確かめる |
| cdk-nag | AwsSolutions。指摘は synth を失敗させる。抑制は、指摘ごとの ID と理由をコードに書く |
| 秘密情報 | gitleaks |
| ワークフロー | actionlint |
| SCA | OSV-Scanner(週1回も動かす) |
| SAST | CodeQL(週1回も動かす) |

## AWS Emulator の使い方

`test/emulator/` が、AWS 製の AWS Emulator のコンテナを起動し、スタックを CloudFormation で入れます。
実 AWS には接続しません。

- バージョンは `test/emulator/versions.env` で固定します。イメージは、公式の rpm から `test/emulator/image/Dockerfile` でビルドします。
- AWS 管理のポリシー(`AWSTransformCustomFullAccess`)は、AWS Emulator に入っていません。
  同じ名前のポリシーを作り、ロールが付けるポリシーの ARN だけを差し替えて入れます。信頼とインラインポリシーと予算は、そのままのテンプレートです。
- Colima を使う環境では、`DOCKER_HOST=unix:///Users/<ユーザー>/.colima/default/docker.sock` を指定します。
