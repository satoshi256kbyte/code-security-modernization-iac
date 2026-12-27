import { Stack, type StackProps } from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import type { Construct } from "constructs";

export interface CostGuardStackProps extends StackProps {
  readonly monthlyLimitUsd: number;
  readonly notificationEmail: string;
}

// Continuum の推論料金と Transform のエージェント分は従量で、件数の上限は請求額の上限にならない。
// 金額の歯止めは、このアカウント全体の月額の予算と通知で作る。
export class CostGuardStack extends Stack {
  constructor(scope: Construct, id: string, props: CostGuardStackProps) {
    super(scope, id, props);

    const subscribers = [{ subscriptionType: "EMAIL", address: props.notificationEmail }];
    const notify = (
      notificationType: "ACTUAL" | "FORECASTED",
      threshold: number,
    ): budgets.CfnBudget.NotificationWithSubscribersProperty => ({
      notification: {
        notificationType,
        comparisonOperator: "GREATER_THAN",
        threshold,
        thresholdType: "PERCENTAGE",
      },
      subscribers,
    });

    new budgets.CfnBudget(this, "MonthlyBudget", {
      budget: {
        budgetName: "code-security-modernization-monthly",
        budgetType: "COST",
        timeUnit: "MONTHLY",
        budgetLimit: { amount: props.monthlyLimitUsd, unit: "USD" },
      },
      notificationsWithSubscribers: [
        notify("ACTUAL", 50),
        notify("ACTUAL", 80),
        notify("ACTUAL", 100),
        notify("FORECASTED", 100),
      ],
    });
  }
}
