import * as cdk from 'aws-cdk-lib/core';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';

export interface CertificateSpec {
  id: string;
  zoneName: string;
  domainName: string;
  alternativeNames: string[];
}

export const CLOUDFRONT_CERTIFICATES: CertificateSpec[] = [
  {
    id: 'anthonygnl-wildcard',
    zoneName: 'anthonygnl.com',
    domainName: '*.anthonygnl.com',
    alternativeNames: ['anthonygnl.com'],
  },
  {
    id: 'reedptokuna',
    zoneName: 'reedptokuna.org',
    domainName: 'reedptokuna.org',
    alternativeNames: ['www.reedptokuna.org'],
  },
];

// CloudFront only accepts certificates from us-east-1, so this stack lives there
// and hands the ARNs to the us-west-2 stack, which publishes them for the apps.
export class CertificatesStack extends cdk.Stack {
  readonly certificateArns: Record<string, string> = {};

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    for (const spec of CLOUDFRONT_CERTIFICATES) {
      const hostedZone = route53.HostedZone.fromLookup(this, `${spec.id}-zone`, {
        domainName: spec.zoneName,
      });

      const certificate = new acm.Certificate(this, `${spec.id}-certificate`, {
        domainName: spec.domainName,
        subjectAlternativeNames: spec.alternativeNames,
        validation: acm.CertificateValidation.fromDns(hostedZone),
      });

      this.certificateArns[spec.id] = certificate.certificateArn;
    }
  }
}
