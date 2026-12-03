# aws-foundation

Account-level AWS resources shared by my personal projects, as one CDK stack (`Foundation`) in us-west-2:

- **Budget alert:** $10/month, emailing at 80% of actual and 100% of forecast spend.
- **CloudFront certificates** in us-east-1 for `*.anthonygnl.com` + `anthonygnl.com`, and `reedptokuna.org` + `www`. Their ARNs are published as SSM parameters `/foundation/certificate/<name>` in us-west-2.

The certificates use `DnsValidatedCertificate`, which is deprecated. It's kept because it creates us-east-1 certificates from this us-west-2 stack without bootstrapping us-east-1, the same way gnl-books and smash-bros do.

App repos keep their own CDK apps and read the certificate ARN at deploy time:

```ts
const certificateArn = ssm.StringParameter.valueForStringParameter(this, '/foundation/certificate/anthonygnl-wildcard');
const certificate = acm.Certificate.fromCertificateArn(this, 'Certificate', certificateArn);
```

## GitHub deploys

Every repo, this one included, deploys from GitHub Actions with the existing hand-made `github-deploy` role:

- The role trusts every `agiannell/*` repo through the account's GitHub OIDC provider and can assume the us-west-2 CDK bootstrap roles.
- Neither the role nor the provider is managed here.
- Each repo needs the role ARN as its `AWS_DEPLOY_ROLE_ARN` repository secret.
- The deploy job sets `permissions: id-token: write` and uses `aws-actions/configure-aws-credentials` with that secret.

## Setup and deploy

```sh
yarn install
yarn test
```

First deploy, locally:

```sh
assume agiannell
BUDGET_ALERT_EMAIL=<email> yarn cdk deploy
```

After that, every push to `main` deploys from GitHub Actions once tests pass. The workflow needs two repository secrets: `AWS_DEPLOY_ROLE_ARN` and `BUDGET_ALERT_EMAIL`.
