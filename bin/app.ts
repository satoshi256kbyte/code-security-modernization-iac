import { App } from "aws-cdk-lib";
import { readConfig } from "../lib/config.js";
import { CostGuardStack } from "../lib/cost-guard-stack.js";
import { addNag } from "../lib/nag.js";
import { TransformScheduleRoleStack } from "../lib/transform-schedule-role-stack.js";

const app = new App();
const config = readConfig((key) => app.node.tryGetContext(key));

new CostGuardStack(app, "CostGuardStack", {
  stackName: "code-security-modernization-cost-guard",
  monthlyLimitUsd: config.monthlyBudgetUsd,
  notificationEmail: config.budgetNotificationEmail,
});
new TransformScheduleRoleStack(app, "TransformScheduleRoleStack", {
  stackName: "code-security-modernization-schedule-role",
});

addNag(app);
