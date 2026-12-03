import { afterAll, describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CloudAssembly } from 'aws-cdk-lib/cx-api';
import { AccountStack, CERTIFICATE_PARAMETER_PREFIX } from '../lib/account-stack';
import { CertificatesStack, CLOUDFRONT_CERTIFICATES } from '../lib/certificates-stack';

afterAll(() => CloudAssembly.cleanupTemporaryDirectories());

// A fake account: with no cached context CDK substitutes dummy hosted zones,
// so nothing here touches AWS.
const account = '111111111111';
const app = new cdk.App();
const certificatesStack = new CertificatesStack(app, 'Certificates', {
  env: { account, region: 'us-east-1' },
  crossRegionReferences: true,
});
const accountStack = new AccountStack(app, 'Account', {
  env: { account, region: 'us-west-2' },
  crossRegionReferences: true,
  certificateArns: certificatesStack.certificateArns,
  budgetAlertEmail: 'alerts@example.com',
});
const certificates = Template.fromStack(certificatesStack);
const accountTemplate = Template.fromStack(accountStack);

describe('certificates', () => {
  it('issues one DNS-validated certificate per entry', () => {
    certificates.resourceCountIs('AWS::CertificateManager::Certificate', CLOUDFRONT_CERTIFICATES.length);
  });

  it('covers the bare domain alongside the anthonygnl.com wildcard', () => {
    certificates.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: '*.anthonygnl.com',
      SubjectAlternativeNames: ['anthonygnl.com'],
      ValidationMethod: 'DNS',
    });
  });

  it('publishes each certificate ARN where apps in us-west-2 can read it', () => {
    for (const { id } of CLOUDFRONT_CERTIFICATES) {
      accountTemplate.hasResourceProperties('AWS::SSM::Parameter', {
        Name: `${CERTIFICATE_PARAMETER_PREFIX}/${id}`,
      });
    }
  });
});

describe('GitHub deploy role', () => {
  it('only trusts the main branch of the owner’s repos', () => {
    accountTemplate.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'github-cdk-deploy',
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
              StringLike: { 'token.actions.githubusercontent.com:sub': 'repo:agiannell/*:ref:refs/heads/main' },
            },
          }),
        ],
      },
    });
  });

  it('can do nothing but assume the CDK bootstrap roles', () => {
    const policies = accountTemplate.findResources('AWS::IAM::Policy');
    const statements = Object.values(policies).flatMap(
      (policy) => (policy as { Properties: { PolicyDocument: { Statement: unknown[] } } }).Properties.PolicyDocument.Statement,
    );

    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Action: 'sts:AssumeRole', Effect: 'Allow' });
  });

  it('does not create a new OIDC provider', () => {
    accountTemplate.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
    accountTemplate.resourceCountIs('AWS::IAM::OIDCProvider', 0);
  });
});

describe('budget', () => {
  it('alerts by email on actual and forecast spend', () => {
    accountTemplate.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetLimit: { Amount: 10, Unit: 'USD' }, TimeUnit: 'MONTHLY' }),
      NotificationsWithSubscribers: [
        Match.objectLike({ Notification: Match.objectLike({ NotificationType: 'ACTUAL', Threshold: 80 }) }),
        Match.objectLike({ Notification: Match.objectLike({ NotificationType: 'FORECASTED', Threshold: 100 }) }),
      ],
    });
  });
});
