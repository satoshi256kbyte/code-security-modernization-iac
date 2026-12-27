import { readFileSync } from "node:fs";
import https from "node:https";
import {
  CloudFormationClient,
  CreateStackCommand,
  DescribeStackEventsCommand,
  DescribeStacksCommand,
} from "@aws-sdk/client-cloudformation";
import {
  BudgetsClient,
  DescribeBudgetCommand,
  DescribeNotificationsForBudgetCommand,
  DescribeSubscribersForNotificationCommand,
} from "@aws-sdk/client-budgets";
import {
  CreatePolicyCommand,
  GetRoleCommand,
  GetRolePolicyCommand,
  IAMClient,
  ListAttachedRolePoliciesCommand,
} from "@aws-sdk/client-iam";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { App } from "aws-cdk-lib";
import { beforeAll, describe, expect, inject, it } from "vitest";
import { CostGuardStack } from "../../lib/cost-guard-stack.js";
import { addNag } from "../../lib/nag.js";
import { TransformScheduleRoleStack } from "../../lib/transform-schedule-role-stack.js";

const { endpoint, caFile } = inject("emulator");
const clientConfig = {
  region: "us-east-1",
  endpoint,
  // 認証は切って起動している。値は何でもよい
  credentials: { accessKeyId: "test", secretAccessKey: "test" },
  requestHandler: new NodeHttpHandler({
    httpsAgent: new https.Agent({ ca: readFileSync(caFile) }),
  }),
};
const cloudformation = new CloudFormationClient(clientConfig);
const iam = new IAMClient(clientConfig);
const budgets = new BudgetsClient(clientConfig);

interface Template {
  Resources: Record<string, { Type: string; Properties: Record<string, unknown> }>;
}

function synthesize(): { costGuard: Template; scheduleRole: Template } {
  const app = new App();
  new CostGuardStack(app, "CostGuard", {
    monthlyLimitUsd: 50,
    notificationEmail: "dev@example.com",
  });
  new TransformScheduleRoleStack(app, "ScheduleRole");
  addNag(app);
  const assembly = app.synth();
  return {
    costGuard: assembly.getStackByName("CostGuard").template as Template,
    scheduleRole: assembly.getStackByName("ScheduleRole").template as Template,
  };
}

async function deploy(name: string, template: Template): Promise<string> {
  const created = await cloudformation.send(
    new CreateStackCommand({
      StackName: name,
      TemplateBody: JSON.stringify(template),
      Capabilities: ["CAPABILITY_NAMED_IAM"],
    }),
  );
  for (let i = 0; i < 60; i++) {
    const { Stacks } = await cloudformation.send(new DescribeStacksCommand({ StackName: name }));
    const status = Stacks?.[0]?.StackStatus ?? "";
    if (status === "CREATE_COMPLETE") return created.StackId ?? "";
    if (status.endsWith("_FAILED") || status.startsWith("ROLLBACK")) {
      const { StackEvents } = await cloudformation.send(
        new DescribeStackEventsCommand({ StackName: name }),
      );
      const reasons = (StackEvents ?? []).flatMap((e) =>
        e.ResourceStatusReason ? [e.ResourceStatusReason] : [],
      );
      throw new Error(`${name}: ${status}: ${reasons.join(" / ")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${name}: 作成が終わらない`);
}

function accountOf(stackId: string): string {
  const account = /^arn:[^:]+:cloudformation:[^:]+:(\d{12}):/.exec(stackId)?.[1];
  if (!account) throw new Error(`スタックの ID からアカウントを取れない(${stackId})`);
  return account;
}

let costGuardAccount = "";
let scheduleRoleAccount = "";

beforeAll(async () => {
  const { costGuard, scheduleRole } = synthesize();

  // AWS 管理のポリシーは、AWS Emulator に入っていない(AWS 管理の名前空間には作れない)。
  // 同じ名前のポリシーを作り、ロールが付けるポリシーの ARN だけを、それに差し替えて入れる。
  // ロールの信頼、インラインポリシー、予算は、synth したテンプレートのまま確かめる
  const standIn = await iam.send(
    new CreatePolicyCommand({
      PolicyName: "AWSTransformCustomFullAccess",
      PolicyDocument: JSON.stringify({
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: "transform-custom:*", Resource: "*" }],
      }),
    }),
  );
  const standInArn = standIn.Policy?.Arn ?? "";
  for (const resource of Object.values(scheduleRole.Resources)) {
    if (resource.Type === "AWS::IAM::Role") resource.Properties.ManagedPolicyArns = [standInArn];
  }

  scheduleRoleAccount = accountOf(await deploy("schedule-role", scheduleRole));
  costGuardAccount = accountOf(await deploy("cost-guard", costGuard));
});

describe("AWS Emulator に入れたスケジュール用のロール", () => {
  it("transform-custom のサービスだけが引き受けられる", async () => {
    const { Role } = await iam.send(
      new GetRoleCommand({ RoleName: "code-security-modernization-schedule-role" }),
    );
    const document = JSON.parse(decodeURIComponent(String(Role?.AssumeRolePolicyDocument))) as {
      Statement: { Effect: string; Principal: { Service: string }; Action: string }[];
    };
    expect(document.Statement).toEqual([
      {
        Effect: "Allow",
        Principal: { Service: "transform-custom.amazonaws.com" },
        Action: "sts:AssumeRole",
      },
    ]);
    expect(Role?.Description).toMatch(/^[\u0020-\u007E]+$/);
  });

  it("AWSTransformCustomFullAccess が付いている", async () => {
    const { AttachedPolicies } = await iam.send(
      new ListAttachedRolePoliciesCommand({
        RoleName: "code-security-modernization-schedule-role",
      }),
    );
    expect(AttachedPolicies?.map((p) => p.PolicyName)).toEqual(["AWSTransformCustomFullAccess"]);
  });

  it("atx/ の下のシークレットを、このアカウントとリージョンで読める", async () => {
    const { PolicyDocument } = await iam.send(
      new GetRolePolicyCommand({
        RoleName: "code-security-modernization-schedule-role",
        PolicyName: "AtxSourceCredentials",
      }),
    );
    const document = JSON.parse(decodeURIComponent(String(PolicyDocument))) as {
      Statement: { Effect: string; Action: string[]; Resource: string }[];
    };
    expect(document.Statement).toEqual([
      {
        Sid: "AtxSourceCredentials",
        Effect: "Allow",
        Action: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
        Resource: `arn:aws:secretsmanager:us-east-1:${scheduleRoleAccount}:secret:atx/*`,
      },
    ]);
  });
});

describe("AWS Emulator に入れた月額の予算", () => {
  it("上限は月 50 ドルで、4つの通知をメールで送る", async () => {
    const accountId = costGuardAccount;
    const { Budget } = await budgets.send(
      new DescribeBudgetCommand({
        AccountId: accountId,
        BudgetName: "code-security-modernization-monthly",
      }),
    );
    expect(Budget?.TimeUnit).toBe("MONTHLY");
    // 金額は文字列で返り、書き方(50 と 50.0)は実装で違うので、数にして比べる
    expect(Number(Budget?.BudgetLimit?.Amount)).toBe(50);
    expect(Budget?.BudgetLimit?.Unit).toBe("USD");

    const { Notifications } = await budgets.send(
      new DescribeNotificationsForBudgetCommand({
        AccountId: accountId,
        BudgetName: "code-security-modernization-monthly",
      }),
    );
    expect(Notifications?.map((n) => [n.NotificationType, n.Threshold])).toEqual(
      expect.arrayContaining([
        ["ACTUAL", 50],
        ["ACTUAL", 80],
        ["ACTUAL", 100],
        ["FORECASTED", 100],
      ]),
    );
    expect(Notifications).toHaveLength(4);
    for (const notification of Notifications ?? []) {
      const { Subscribers } = await budgets.send(
        new DescribeSubscribersForNotificationCommand({
          AccountId: accountId,
          BudgetName: "code-security-modernization-monthly",
          Notification: notification,
        }),
      );
      expect(Subscribers).toEqual([{ SubscriptionType: "EMAIL", Address: "dev@example.com" }]);
    }
  });
});
