import { describe, expect, it } from "vitest";
import { readConfig } from "../../lib/config.js";

const reader = (values: Record<string, unknown>) => (key: string) => values[key];

describe("readConfig", () => {
  it("月額の上限と通知先を読む", () => {
    expect(
      readConfig(reader({ monthlyBudgetUsd: "50", budgetNotificationEmail: "dev@example.com" })),
    ).toEqual({ monthlyBudgetUsd: 50, budgetNotificationEmail: "dev@example.com" });
  });

  it.each([
    ["月額の上限がない", { budgetNotificationEmail: "dev@example.com" }],
    ["通知先がない", { monthlyBudgetUsd: "50" }],
    [
      "月額の上限が数でない",
      { monthlyBudgetUsd: "abc", budgetNotificationEmail: "dev@example.com" },
    ],
    ["月額の上限が 0", { monthlyBudgetUsd: "0", budgetNotificationEmail: "dev@example.com" }],
    ["月額の上限が負", { monthlyBudgetUsd: "-1", budgetNotificationEmail: "dev@example.com" }],
    [
      "通知先がメールアドレスの形でない",
      { monthlyBudgetUsd: "50", budgetNotificationEmail: "dev" },
    ],
    ["値が空の文字列", { monthlyBudgetUsd: "", budgetNotificationEmail: "dev@example.com" }],
  ])("%s ときは断る", (_name, values) => {
    expect(() => readConfig(reader(values))).toThrow();
  });
});
