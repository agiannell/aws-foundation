# aws-foundation

Account-level AWS resources shared by my personal projects, as one CDK stack (`Foundation`) in us-west-2:

- **`github-cdk-deploy` role** for GitHub Actions over OIDC.
- **Budget alert:** $10/month, emailing at 80% of actual and 100% of forecast spend.
- **CloudFront certificates** in us-east-1 for `*.anthonygnl.com` + `anthonygnl.com`, and `reedptokuna.org` + `www`. Their ARNs are published as SSM parameters `/foundation/certificate/<name>` in us-west-2.

The certificates use `DnsValidatedCertificate`, which is deprecated. It's kept because it creates us-east-1 certificates from this us-west-2 stack without bootstrapping us-east-1, the same way gnl-books and smash-bros do.

App repos keep their own CDK apps and read the certificate ARN at deploy time:

```ts
const certificateArn = ssm.StringParameter.valueForStringParameter(this, '/foundation/certificate/anthonygnl-wildcard');
const certificate = acm.Certificate.fromCertificateArn(this, 'Certificate', certificateArn);
```

## Deploy role

`github-cdk-deploy` trusts GitHub Actions runs on `refs/heads/main` of any `agiannell/*` repo, and can only assume the us-west-2 CDK bootstrap roles. To use it from a repo:

1. Add the role ARN (the stack's `DeployRoleArn` output) as the `AWS_DEPLOY_ROLE_ARN` repository secret.
2. In the deploy job, set `permissions: id-token: write` and use `aws-actions/configure-aws-credentials` with that secret.

The account's GitHub OIDC provider and the older hand-made `github-deploy` role are not managed here. Other stacks still use the old role.

## Setup and deploy

```sh
yarn install
yarn test
```

The first deploy runs locally, because the deploy role doesn't exist yet:

```sh
assume agiannell
BUDGET_ALERT_EMAIL=<email> yarn cdk deploy
```

After that, every push to `main` deploys from GitHub Actions once tests pass. The workflow needs two repository secrets: `AWS_DEPLOY_ROLE_ARN` and `BUDGET_ALERT_EMAIL`.
