import { afterAll, describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CloudAssembly } from 'aws-cdk-lib/cx-api';
import { CLOUDFRONT_CERTIFICATES, FoundationStack } from '../lib/foundation-stack';

afterAll(() => CloudAssembly.cleanupTemporaryDirectories());

// A fake account: with no cached context CDK substitutes dummy hosted zones,
// so nothing here touches AWS. gnlfamily.com gets its own ID, to tell its zone apart.
const app = new cdk.App({
  context: {
    'hosted-zone:account=111111111111:domainName=gnlfamily.com:region=us-west-2': {
      Id: '/hostedzone/ZGNLFAMILY',
      Name: 'gnlfamily.com.',
    },
  },
});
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
});

describe('parameters', () => {
  // Other repos read these exact names at deploy time, so they are spelled out
  // rather than built from the constants: renaming one must fail here, not in
  // the next deploy of an app.
  it('publishes each ARN under the name apps read', () => {
    const names = Object.values(template.findResources('AWS::SSM::Parameter')).map(
      (parameter) => parameter.Properties.Name,
    );

    expect(names.sort()).toEqual([
      '/foundation/certificate/anthonygnl-wildcard',
      '/foundation/certificate/gnlfamily-wildcard',
      '/foundation/certificate/reedptokuna',
      '/foundation/email/gnlfamily',
    ]);
  });
});

describe('email', () => {
  const identities = template.findResources('AWS::SES::EmailIdentity');
  const identityId = Object.keys(identities)[0]!;
  const records = Object.values(template.findResources('AWS::Route53::RecordSet'));
  const recordsNamed = (name: string) =>
    records.map((record) => record.Properties).filter((properties) => properties.Name === name);

  it('makes one SES identity, for gnlfamily.com', () => {
    template.resourceCountIs('AWS::SES::EmailIdentity', 1);
    template.hasResourceProperties('AWS::SES::EmailIdentity', { EmailIdentity: 'gnlfamily.com' });
  });

  it.each([1, 2, 3])('puts DKIM record %i in the gnlfamily.com zone under the name SES gives', (token) => {
    // The name SES gives is already complete, so nothing may be appended to it.
    template.hasResourceProperties('AWS::Route53::RecordSet', {
      HostedZoneId: 'ZGNLFAMILY',
      Type: 'CNAME',
      Name: { 'Fn::GetAtt': [identityId, `DkimDNSTokenName${token}`] },
      ResourceRecords: [{ 'Fn::GetAtt': [identityId, `DkimDNSTokenValue${token}`] }],
    });
  });

  it('uses mail.gnlfamily.com as the MAIL FROM domain, and the SES one if its MX record is not found', () => {
    template.hasResourceProperties('AWS::SES::EmailIdentity', {
      MailFromAttributes: { MailFromDomain: 'mail.gnlfamily.com', BehaviorOnMxFailure: 'USE_DEFAULT_VALUE' },
    });
  });

  it('gives the MAIL FROM domain one MX record and its SPF record', () => {
    expect(recordsNamed('mail.gnlfamily.com.')).toEqual([
      expect.objectContaining({
        HostedZoneId: 'ZGNLFAMILY',
        Type: 'MX',
        ResourceRecords: ['10 feedback-smtp.us-west-2.amazonses.com'],
      }),
      expect.objectContaining({
        HostedZoneId: 'ZGNLFAMILY',
        Type: 'TXT',
        ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'],
      }),
    ]);
  });

  it('publishes a DMARC policy that only monitors, with no report address', () => {
    expect(recordsNamed('_dmarc.gnlfamily.com.')).toEqual([
      expect.objectContaining({
        HostedZoneId: 'ZGNLFAMILY',
        Type: 'TXT',
        ResourceRecords: ['"v=DMARC1; p=none"'],
      }),
    ]);
  });

  it('makes no record beyond the DKIM, MAIL FROM and DMARC ones, so none at gnlfamily.com itself', () => {
    const fixedNames = records.map((record) => record.Properties.Name).filter((name) => typeof name === 'string');

    expect(records).toHaveLength(6);
    expect(fixedNames.sort()).toEqual(['_dmarc.gnlfamily.com.', 'mail.gnlfamily.com.', 'mail.gnlfamily.com.']);
  });

  it('keeps the identity and its records if they are removed, but not after a rolled-back create', () => {
    const kept = [...Object.values(identities), ...records];

    expect(kept).toHaveLength(7);
    for (const resource of kept) {
      expect(resource).toMatchObject({ DeletionPolicy: 'RetainExceptOnCreate', UpdateReplacePolicy: 'Retain' });
    }
  });

  it('publishes the identity ARN', () => {
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/foundation/email/gnlfamily',
      Value: {
        'Fn::Join': ['', Match.arrayWith([':ses:us-west-2:111111111111:identity/', { Ref: identityId }])],
      },
    });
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
