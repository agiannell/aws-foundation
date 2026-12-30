# aws-foundation

Account-level AWS resources shared by my personal projects, as one CDK stack (`Foundation`) in us-west-2:

- **Budget alert:** $10/month, emailing at 80% of actual and 100% of forecast spend.
- **CloudFront certificates** in us-east-1 for `*.anthonygnl.com` + `anthonygnl.com`, `reedptokuna.org` + `www`, and `*.gnlfamily.com` + `gnlfamily.com`. Their ARNs are published as SSM parameters `/foundation/certificate/<name>` in us-west-2.
- **Email sender:** an SES identity for `gnlfamily.com` in us-west-2, with its DNS records. See [Sending email](#sending-email).

The certificates use `DnsValidatedCertificate`, which is deprecated. It's kept because it creates us-east-1 certificates from this us-west-2 stack without bootstrapping us-east-1.

App repos keep their own CDK apps and read the certificate ARN at deploy time:

```ts
const certificateArn = ssm.StringParameter.valueForStringParameter(this, '/foundation/certificate/anthonygnl-wildcard');
const certificate = acm.Certificate.fromCertificateArn(this, 'Certificate', certificateArn);
```

## Sending email

Every project sends through the one `gnlfamily.com` identity, with SES in us-west-2, as `no-reply@gnlfamily.com` with its own name as the sender name: `gnl-books <no-reply@gnlfamily.com>`. Nothing receives mail there, so replies bounce.

The identity's ARN is in the SSM parameter `/foundation/email/gnlfamily`. A Lambda function that sends (`sender` here) needs permission to use it:

```ts
const emailIdentityArn = ssm.StringParameter.valueForStringParameter(this, '/foundation/email/gnlfamily');
sender.addToRolePolicy(
  new iam.PolicyStatement({ actions: ['ses:SendEmail', 'ses:SendRawEmail'], resources: [emailIdentityArn] }),
);
```

A Cognito user pool takes this as its `email` property. `sesVerifiedDomain` points it at the shared identity, so it doesn't need the parameter:

```ts
email: cognito.UserPoolEmail.withSES({
  fromEmail: 'no-reply@gnlfamily.com',
  fromName: 'gnl-books',
  sesRegion: 'us-west-2',
  sesVerifiedDomain: 'gnlfamily.com',
}),
```

`mail.gnlfamily.com` is the MAIL FROM domain, where bounces go. Nobody sends from an address on it, because [AWS says not to](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html). If SES can't find its MX record, mail still goes out, with an `amazonses.com` MAIL FROM.

All projects share:

- **Reputation:** one project's bounces and spam complaints hurt delivery for all of them.
- **Limits:** the SES sending quota and rate are for the whole account. While the account is in the SES sandbox, it can send only to verified addresses, and a send can also need permission for the recipient's address.

After the first deploy, check that SES has verified the domain (it can take up to 72 hours). This only reads:

```sh
assume agiannell
aws sesv2 get-email-identity --region us-west-2 --email-identity gnlfamily.com \
  --query '{verified: VerifiedForSendingStatus, dkim: DkimAttributes.Status, mailFrom: MailFromAttributes.MailFromDomainStatus}'
```

Expect `true`, `SUCCESS` and `SUCCESS`.

The identity and its DNS records stay in AWS if the stack is deleted or they are taken out of it. Before the stack can create them again, delete them by hand.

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

Dependabot proposes updates monthly. A CDK update changes what a deploy does, so its PR has to list the differences in the template.
