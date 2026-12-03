import * as cdk from 'aws-cdk-lib/core';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

const GITHUB_OWNER = 'agiannell';
const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';
const BOOTSTRAPPED_REGIONS = ['us-west-2', 'us-east-1'];
const MONTHLY_BUDGET_USD = 10;

export const CERTIFICATE_PARAMETER_PREFIX = '/foundation/certificate';

export interface AccountStackProps extends cdk.StackProps {
  certificateArns: Record<string, string>;
  budgetAlertEmail: string;
}

export class AccountStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AccountStackProps) {
    super(scope, id, props);

    this.createDeployRole();
    this.createMonthlyBudget(props.budgetAlertEmail);
    this.publishCertificateArns(props.certificateArns);
  }

  // The account's GitHub OIDC provider already exists (there can only be one per
  // URL) and the older hand-made `github-deploy` role still depends on it.
  private createDeployRole() {
    const provider = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
      this,
      'GitHubOidcProvider',
      `arn:${this.partition}:iam::${this.account}:oidc-provider/${GITHUB_OIDC_HOST}`,
    );

    const role = new iam.Role(this, 'GitHubCdkDeployRole', {
      roleName: 'github-cdk-deploy',
      description: `Assumed by GitHub Actions on the main branch of ${GITHUB_OWNER}'s repos to run cdk deploy`,
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(provider.openIdConnectProviderArn, {
        StringEquals: { [`${GITHUB_OIDC_HOST}:aud`]: 'sts.amazonaws.com' },
        StringLike: { [`${GITHUB_OIDC_HOST}:sub`]: `repo:${GITHUB_OWNER}/*:ref:refs/heads/main` },
      }),
    });

    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: BOOTSTRAPPED_REGIONS.map(
          (region) => `arn:${this.partition}:iam::${this.account}:role/cdk-*-${region}`,
        ),
      }),
    );

    new cdk.CfnOutput(this, 'DeployRoleArn', { value: role.roleArn });
  }

  private createMonthlyBudget(alertEmail: string) {
    const subscribers = [{ subscriptionType: 'EMAIL', address: alertEmail }];
    const alertAt = (threshold: number, notificationType: 'ACTUAL' | 'FORECASTED') => ({
      notification: {
        comparisonOperator: 'GREATER_THAN',
        notificationType,
        threshold,
        thresholdType: 'PERCENTAGE',
      },
      subscribers,
    });

    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: 'personal-projects-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: MONTHLY_BUDGET_USD, unit: 'USD' },
      },
      notificationsWithSubscribers: [alertAt(80, 'ACTUAL'), alertAt(100, 'FORECASTED')],
    });
  }

  // Apps read these with ssm.StringParameter.valueForStringParameter at deploy
  // time, so they never hold a CloudFormation export that would lock this stack.
  private publishCertificateArns(certificateArns: Record<string, string>) {
    for (const [name, arn] of Object.entries(certificateArns)) {
      new ssm.StringParameter(this, `${name}-certificate-arn`, {
        parameterName: `${CERTIFICATE_PARAMETER_PREFIX}/${name}`,
        stringValue: arn,
        description: `us-east-1 ACM certificate ARN for CloudFront (${name})`,
      });
    }
  }
}
