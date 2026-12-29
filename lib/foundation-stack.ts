import * as cdk from 'aws-cdk-lib/core';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

const MONTHLY_BUDGET_USD = 10;

const EMAIL_DOMAIN = 'gnlfamily.com';
const MAIL_FROM_DOMAIN = `mail.${EMAIL_DOMAIN}`;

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
  {
    id: 'gnlfamily-wildcard',
    zoneName: 'gnlfamily.com',
    domainName: '*.gnlfamily.com',
    alternativeNames: ['gnlfamily.com'],
  },
];

export interface FoundationStackProps extends cdk.StackProps {
  budgetAlertEmail: string;
}

export class FoundationStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: FoundationStackProps) {
    super(scope, id, props);

    this.createMonthlyBudget(props.budgetAlertEmail);
    this.createCloudFrontCertificates();
    this.createEmailSender();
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
  // bootstrapping us-east-1 (a custom resource calls ACM there). If CDK removes
  // the class, only this changes.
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

  private createEmailSender() {
    const hostedZone = route53.HostedZone.fromLookup(this, 'email-zone', { domainName: EMAIL_DOMAIN });

    // Also makes the DKIM records and the MAIL FROM domain's MX and SPF records.
    const identity = new ses.EmailIdentity(this, 'email-identity', {
      identity: ses.Identity.publicHostedZone(hostedZone),
      mailFromDomain: MAIL_FROM_DOMAIN,
      mailFromBehaviorOnMxFailure: ses.MailFromBehaviorOnMxFailure.USE_DEFAULT_VALUE,
    });

    // No report address: this repo is public.
    const dmarcRecord = new route53.TxtRecord(this, 'dmarc-record', {
      zone: hostedZone,
      recordName: `_dmarc.${EMAIL_DOMAIN}`,
      values: ['v=DMARC1; p=none'],
    });

    // A rolled-back create must not leave anything that would block the next try.
    for (const kept of [identity, dmarcRecord]) {
      cdk.RemovalPolicies.of(kept).retainOnUpdateOrDelete();
    }

    new ssm.StringParameter(this, 'email-identity-arn', {
      parameterName: '/foundation/email/gnlfamily',
      stringValue: identity.emailIdentityArn,
      description: `SES identity ARN for sending mail from ${EMAIL_DOMAIN}`,
    });
  }
}
