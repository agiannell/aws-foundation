import { afterAll, describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CloudAssembly } from 'aws-cdk-lib/cx-api';
import { CERTIFICATE_PARAMETER_PREFIX, CLOUDFRONT_CERTIFICATES, FoundationStack } from '../lib/foundation-stack';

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

  it('publishes each certificate ARN for apps to read', () => {
    for (const { id } of CLOUDFRONT_CERTIFICATES) {
      template.hasResourceProperties('AWS::SSM::Parameter', {
        Name: `${CERTIFICATE_PARAMETER_PREFIX}/${id}`,
      });
    }
  });
});

describe('GitHub deploy role', () => {
  it('only trusts the main branch of the owner’s repos', () => {
    template.hasResourceProperties('AWS::IAM::Role', {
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

  it('can do nothing but assume the us-west-2 CDK bootstrap roles', () => {
    const roles = template.findResources('AWS::IAM::Role', { Properties: { RoleName: 'github-cdk-deploy' } });
    const [roleId] = Object.keys(roles);
    const policies = template.findResources('AWS::IAM::Policy', {
      Properties: { Roles: [{ Ref: roleId }] },
    });
    const statements = Object.values(policies).flatMap(
      (policy) => (policy as { Properties: { PolicyDocument: { Statement: unknown[] } } }).Properties.PolicyDocument.Statement,
    );

    expect(statements).toEqual([
      expect.objectContaining({
        Action: 'sts:AssumeRole',
        Effect: 'Allow',
        Resource: expect.objectContaining({ 'Fn::Join': expect.anything() }),
      }),
    ]);
    expect(JSON.stringify(statements)).toContain(':role/cdk-*-us-west-2');
  });

  it('does not create a new OIDC provider', () => {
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
