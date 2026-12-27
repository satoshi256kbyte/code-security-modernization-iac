import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import * as iam from "aws-cdk-lib/aws-iam";
import { describe, expect, it } from "vitest";
import { CostGuardStack } from "../../lib/cost-guard-stack.js";
import { addNag } from "../../lib/nag.js";
import { TransformScheduleRoleStack } from "../../lib/transform-schedule-role-stack.js";

// findResources は、リソースの中身を any で返すので、読む側で型を付ける
function firstProperties(template: Template, type: string): Record<string, unknown> {
  const resource = Object.values(template.findResources(type))[0] as
    { Properties: Record<string, unknown> } | undefined;
  if (!resource) throw new Error(`${type} がない`);
  return resource.Properties;
}

function costGuard(): Template {
  const app = new App();
  const stack = new CostGuardStack(app, "CostGuard", {
    monthlyLimitUsd: 50,
    notificationEmail: "dev@example.com",
  });
  addNag(app);
  app.synth();
  return Template.fromStack(stack);
}

function scheduleRole(): Template {
  const app = new App();
  const stack = new TransformScheduleRoleStack(app, "ScheduleRole");
  addNag(app);
  app.synth();
  return Template.fromStack(stack);
}

describe("CostGuardStack", () => {
  it("月額の予算を1つ作る", () => {
    costGuard().hasResourceProperties("AWS::Budgets::Budget", {
      Budget: {
        BudgetType: "COST",
        TimeUnit: "MONTHLY",
        BudgetLimit: { Amount: 50, Unit: "USD" },
      },
    });
    costGuard().resourceCountIs("AWS::Budgets::Budget", 1);
  });

  it("実績の 50%、80%、100% と、見込みの 100% を、メールで知らせる", () => {
    const notifications = firstProperties(costGuard(), "AWS::Budgets::Budget")
      .NotificationsWithSubscribers as {
      Notification: { NotificationType: string; Threshold: number };
      Subscribers: { SubscriptionType: string; Address: string }[];
    }[];
    expect(
      notifications.map((n) => [n.Notification.NotificationType, n.Notification.Threshold]),
    ).toEqual([
      ["ACTUAL", 50],
      ["ACTUAL", 80],
      ["ACTUAL", 100],
      ["FORECASTED", 100],
    ]);
    for (const n of notifications) {
      expect(n.Subscribers).toEqual([{ SubscriptionType: "EMAIL", Address: "dev@example.com" }]);
    }
  });
});

describe("TransformScheduleRoleStack", () => {
  it("transform-custom のサービスだけが引き受けられる", () => {
    scheduleRole().hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Effect: "Allow",
            Action: "sts:AssumeRole",
            Principal: { Service: "transform-custom.amazonaws.com" },
          }),
        ],
      },
    });
  });

  it("AWSTransformCustomFullAccess を付ける", () => {
    expect(
      JSON.stringify(firstProperties(scheduleRole(), "AWS::IAM::Role").ManagedPolicyArns),
    ).toContain("policy/AWSTransformCustomFullAccess");
  });

  it("atx/ の下のシークレットだけを読める", () => {
    scheduleRole().hasResourceProperties("AWS::IAM::Role", {
      Policies: [
        {
          PolicyName: "AtxSourceCredentials",
          PolicyDocument: {
            Statement: [
              {
                Sid: "AtxSourceCredentials",
                Effect: "Allow",
                Action: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
                Resource: Match.anyValue(),
              },
            ],
          },
        },
      ],
    });
    expect(JSON.stringify(firstProperties(scheduleRole(), "AWS::IAM::Role").Policies)).toContain(
      ":secret:atx/*",
    );
  });

  it("IAM の説明は、IAM が受け付ける文字だけにする", () => {
    expect(firstProperties(scheduleRole(), "AWS::IAM::Role").Description).toMatch(
      /^[\u0020-\u007E]*$/,
    );
  });
});

describe("cdk-nag", () => {
  it("抑制のない広い権限は、synth を失敗させる", () => {
    const app = new App();
    const stack = new Stack(app, "Bad");
    new iam.Role(stack, "Admin", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("AdministratorAccess")],
    });
    addNag(app);
    expect(() => app.synth()).toThrow();
  });
});
