import { afterAll, describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CloudAssembly } from 'aws-cdk-lib/cx-api';
import { CLOUDFRONT_CERTIFICATES, FoundationStack } from '../lib/foundation-stack';

afterAll(() => CloudAssembly.cleanupTemporaryDirectories());

// A fake account: with no cached context CDK substitutes dummy hosted zones,
// so nothing here touches AWS.
const app = new cdk.App();
const stack = new FoundationStack(app, 'Foundation', {
  env: { account: '111111111111', region: 'us-west-2' },
  budgetAlertEmail: 'alerts@example.com',
});
const template = Template.fromStack(stack);

describe('certificates', () => {
  it('requests one certificate per entry in us-east-1, where CloudFront needs them', () => {
    const certificates = template.findResources('AWS::CloudFormation::CustomResource', {
      Properties: { Region: 'us-east-1' },
    });

    expect(Object.keys(certificates)).toHaveLength(CLOUDFRONT_CERTIFICATES.length);
  });

  it('covers the bare domain alongside the anthonygnl.com wildcard', () => {
    template.hasResourceProperties('AWS::CloudFormation::CustomResource', {
      DomainName: '*.anthonygnl.com',
      SubjectAlternativeNames: ['anthonygnl.com'],
    });
  });

  it('covers the bare domain alongside the gnlfamily.com wildcard', () => {
    template.hasResourceProperties('AWS::CloudFormation::CustomResource', {
      DomainName: '*.gnlfamily.com',
      SubjectAlternativeNames: ['gnlfamily.com'],
    });
  });

  // Other repos read these exact names at deploy time, so they are spelled out
  // rather than built from the constants: renaming one must fail here, not in
  // the next deploy of an app.
  it('publishes each certificate ARN under the name apps read', () => {
    const names = Object.values(template.findResources('AWS::SSM::Parameter')).map(
      (parameter) => parameter.Properties.Name,
    );

    expect(names.sort()).toEqual([
      '/foundation/certificate/anthonygnl-wildcard',
      '/foundation/certificate/gnlfamily-wildcard',
      '/foundation/certificate/reedptokuna',
    ]);
  });
});

describe('GitHub access', () => {
  it('leaves the OIDC provider and deploy role to the existing hand-made github-deploy', () => {
    const webIdentityRoles = Object.values(template.findResources('AWS::IAM::Role')).filter((role) =>
      JSON.stringify(role).includes('AssumeRoleWithWebIdentity'),
    );

    expect(webIdentityRoles).toHaveLength(0);
    template.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 0);
  });
});

describe('budget', () => {
  it('alerts by email on actual and forecast spend', () => {
    template.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetLimit: { Amount: 10, Unit: 'USD' }, TimeUnit: 'MONTHLY' }),
      NotificationsWithSubscribers: [
        Match.objectLike({ Notification: Match.objectLike({ NotificationType: 'ACTUAL', Threshold: 80 }) }),
        Match.objectLike({ Notification: Match.objectLike({ NotificationType: 'FORECASTED', Threshold: 100 }) }),
      ],
    });
  });
});
