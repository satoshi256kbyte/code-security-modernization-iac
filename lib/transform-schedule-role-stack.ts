import { Stack, type StackProps, Validations } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";

// AWS Transform continuous modernization の、AWS 管理のインフラで動くスケジュールが引き受けるロール。
// 作り方は公式の「Execution role for AWS managed schedules」のとおり。
// https://docs.aws.amazon.com/transform/latest/userguide/ct-working-with.html
export class TransformScheduleRoleStack extends Stack {
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    this.role = new iam.Role(this, "ScheduleRole", {
      roleName: "code-security-modernization-schedule-role",
      description: "Assumed by AWS Transform continuous modernization on each scheduled run",
      assumedBy: new iam.ServicePrincipal("transform-custom.amazonaws.com"),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("AWSTransformCustomFullAccess")],
      inlinePolicies: {
        AtxSourceCredentials: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              sid: "AtxSourceCredentials",
              actions: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
              resources: [
                `arn:${this.partition}:secretsmanager:${this.region}:${this.account}:secret:atx/*`,
              ],
            }),
          ],
        }),
      },
    });

    // 指摘ごとの ID で抑制する。ルール ID だけで抑制すると、同じロールの別のワイルドカードまで見逃すため
    Validations.of(this.role).acknowledge({
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/AWSTransformCustomFullAccess]",
      reason:
        "公式の手順が、実行ロールに AWSTransformCustomFullAccess を付けると決めている。同等の権限を自前の管理ポリシーにすると、AWS の更新に追従できない",
    });
    Validations.of(this.role).acknowledge({
      id: "AwsSolutions-IAM5[Resource::arn:<AWS::Partition>:secretsmanager:<AWS::Region>:<AWS::AccountId>:secret:atx/*]",
      reason:
        "Transform がソースのトークンを atx/ の下に、ソースごとの名前で作る。名前を前もって決められないので、接頭辞でこのアカウントとリージョンのシークレットに限る",
    });
  }
}
