#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { FoundationStack } from '../lib/foundation-stack';

// The account and the alert address come from the deploy environment, never
// from source: this repo is public.
const budgetAlertEmail = process.env.BUDGET_ALERT_EMAIL;
if (!budgetAlertEmail) {
  throw new Error('BUDGET_ALERT_EMAIL must be set');
}

const app = new cdk.App();

new FoundationStack(app, 'Foundation', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-west-2' },
  budgetAlertEmail,
});
