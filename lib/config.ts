// 値は cdk.json にも環境変数にも書かず、-c で渡す。別のアカウントや宛先で動かさないため、既定値は持たせない
export interface Config {
  readonly monthlyBudgetUsd: number;
  readonly budgetNotificationEmail: string;
}

type ContextReader = (key: string) => unknown;

function required(read: ContextReader, key: string): string {
  const value = read(key);
  if (typeof value !== "string" || value === "") {
    throw new Error(`-c ${key}=<値> を指定する`);
  }
  return value;
}

export function readConfig(read: ContextReader): Config {
  const limit = Number(required(read, "monthlyBudgetUsd"));
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new Error("monthlyBudgetUsd は 0 より大きい数にする");
  }
  const email = required(read, "budgetNotificationEmail");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("budgetNotificationEmail はメールアドレスの形にする");
  }
  return { monthlyBudgetUsd: limit, budgetNotificationEmail: email };
}
