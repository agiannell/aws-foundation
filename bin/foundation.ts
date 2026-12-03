#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { AccountStack } from '../lib/account-stack';
import { CertificatesStack } from '../lib/certificates-stack';

// The account and the alert address come from the deploy environment, never
// from source: this repo is public.
const account = process.env.CDK_DEFAULT_ACCOUNT;
const budgetAlertEmail = process.env.BUDGET_ALERT_EMAIL;
if (!budgetAlertEmail) {
  throw new Error('BUDGET_ALERT_EMAIL must be set');
}

const app = new cdk.App();

const certificates = new CertificatesStack(app, 'Foundation-us-east-1', {
  env: { account, region: 'us-east-1' },
  crossRegionReferences: true,
});

new AccountStack(app, 'Foundation-us-west-2', {
  env: { account, region: 'us-west-2' },
  crossRegionReferences: true,
  certificateArns: certificates.certificateArns,
  budgetAlertEmail,
});
