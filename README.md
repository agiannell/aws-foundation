# aws-foundation

Account-level AWS resources shared by my personal projects, as a CDK app with two stacks.

| Stack | Region | Contents |
|---|---|---|
| `Foundation-us-east-1` | us-east-1 | ACM certificates for CloudFront: `*.anthonygnl.com` + `anthonygnl.com`, and `reedptokuna.org` + `www` |
| `Foundation-us-west-2` | us-west-2 | `github-cdk-deploy` OIDC role, $10/month budget alert, and SSM parameters `/foundation/certificate/<name>` holding the certificate ARNs |

App repos keep their own CDK apps and read what they need from here at deploy time:

```ts
const certificateArn = ssm.StringParameter.valueForStringParameter(this, '/foundation/certificate/anthonygnl-wildcard');
const certificate = acm.Certificate.fromCertificateArn(this, 'Certificate', certificateArn);
```

## Deploy role

`github-cdk-deploy` trusts GitHub Actions runs on `refs/heads/main` of any `agiannell/*` repo, and can only assume the CDK bootstrap roles in us-west-2 and us-east-1. To use it from a repo:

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
yarn cdk bootstrap aws://<AWS_ACCOUNT_ID>/us-east-1   # once; us-west-2 is already bootstrapped
BUDGET_ALERT_EMAIL=<email> yarn cdk deploy --all
```

After that, every push to `main` deploys from GitHub Actions once tests pass. The workflow needs two repository secrets: `AWS_DEPLOY_ROLE_ARN` and `BUDGET_ALERT_EMAIL`.
