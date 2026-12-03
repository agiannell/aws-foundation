import * as cdk from 'aws-cdk-lib/core';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

const GITHUB_OWNER = 'agiannell';
const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';
const MONTHLY_BUDGET_USD = 10;

export const CERTIFICATE_PARAMETER_PREFIX = '/foundation/certificate';

export interface CertificateSpec {
  id: string;
  zoneName: string;
  domainName: string;
  alternativeNames: string[];
}

export const CLOUDFRONT_CERTIFICATES: CertificateSpec[] = [
  {
    id: 'anthonygnl-wildcard',
    zoneName: 'anthonygnl.com',
    domainName: '*.anthonygnl.com',
    alternativeNames: ['anthonygnl.com'],
  },
  {
    id: 'reedptokuna',
    zoneName: 'reedptokuna.org',
    domainName: 'reedptokuna.org',
    alternativeNames: ['www.reedptokuna.org'],
  },
];

export interface FoundationStackProps extends cdk.StackProps {
  budgetAlertEmail: string;
}

export class FoundationStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: FoundationStackProps) {
    super(scope, id, props);

    this.createDeployRole();
    this.createMonthlyBudget(props.budgetAlertEmail);
    this.createCloudFrontCertificates();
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
        resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-*-${this.region}`],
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

  // CloudFront only accepts us-east-1 certificates. DnsValidatedCertificate is
  // deprecated, but it creates them from this us-west-2 stack without
  // bootstrapping us-east-1 (a custom resource calls ACM there), the same way
  // gnl-books and smash-bros do. If CDK removes the class, only this changes.
  //
  // Apps read the ARNs with ssm.StringParameter.valueForStringParameter at
  // deploy time, so they never hold a CloudFormation export that would lock
  // this stack.
  private createCloudFrontCertificates() {
    for (const spec of CLOUDFRONT_CERTIFICATES) {
      const hostedZone = route53.HostedZone.fromLookup(this, `${spec.id}-zone`, {
        domainName: spec.zoneName,
      });

      const certificate = new acm.DnsValidatedCertificate(this, `${spec.id}-certificate`, {
        domainName: spec.domainName,
        subjectAlternativeNames: spec.alternativeNames,
        hostedZone,
        region: 'us-east-1',
      });

      new ssm.StringParameter(this, `${spec.id}-certificate-arn`, {
        parameterName: `${CERTIFICATE_PARAMETER_PREFIX}/${spec.id}`,
        stringValue: certificate.certificateArn,
        description: `us-east-1 ACM certificate ARN for CloudFront (${spec.id})`,
      });
    }
  }
}
