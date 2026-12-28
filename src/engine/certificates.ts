/**
 * The certificates of a cloud in HTTPS. The files are stand-ins in the form of real ones: each holds a name, and the
 * simulation knows the dates behind it. They are counted from the start of the lab.
 */
import { textOf } from './deployed.ts';
import type { Certificate, CloudState, Deployment } from './types.ts';

export const CURRENT = 'island-1';
export const RENEWED = 'island-2';
const AUTHORITY = 'island-authority';
const DAY = 86_400_000;

const block = (kind: string, name: string) => {
  const body = btoa(`This is a stand-in, made for a lab of OzarLand. It protects nothing. ${kind}: ${name}`);
  return `-----BEGIN ${kind}-----\n${body.replace(/.{64}/g, '$&\n').trimEnd()}\n-----END ${kind}-----\n`;
};
export const certificate = (name: string) => block('CERTIFICATE', name);
const key = (name: string) => block('PRIVATE KEY', name);

/** What the deploy host had when the cloud was deployed. */
export const deployedCertificates = () => ({
  'haproxy.pem': certificate(CURRENT) + key(CURRENT),
  'haproxy-internal.pem': certificate(CURRENT) + key(CURRENT),
  'ca/island.crt': certificate(AUTHORITY),
});
/** What the authority sends. */
export const renewedCertificate = () => ({ 'cloud.crt': certificate(RENEWED), 'cloud.key': key(RENEWED) });

/** `left`: in how many days the one in use ends. */
export function certificatesOf(now: number, left: number): Record<string, Certificate> {
  const from = (days: number) => Math.floor(now / 1000) * 1000 + days * DAY;
  const issuer = 'CN = The authority of the island';
  return {
    [CURRENT]: { subject: 'CN = 192.0.2.5', issuer, from: from(left - 365), to: from(left) },
    [RENEWED]: { subject: 'CN = 192.0.2.5', issuer, from: from(-1), to: from(364) },
    [AUTHORITY]: { subject: issuer, issuer, from: from(left - 730), to: from(2920) },
  };
}

/** The names of the certificates and of the keys in a file, in their order. */
export function readPem(text: string): { certificates: string[]; keys: string[] } {
  const found = { certificates: [] as string[], keys: [] as string[] };
  for (const [, kind, body = ''] of text.matchAll(/-----BEGIN (CERTIFICATE|PRIVATE KEY)-----\n([\w+/=\n]+?)\n-----END \1-----/g)) {
    let name: string | undefined;
    try {
      name = /: (\S+)$/.exec(atob(body.replaceAll('\n', '')))?.[1];
    } catch {
      // Someone changed a letter.
    }
    if (name) found[kind === 'CERTIFICATE' ? 'certificates' : 'keys'].push(name);
  }
  return found;
}

/** The name of the certificate, when HAProxy can use the file: it needs the certificate and its own key. */
export function usable(text: string | undefined): string | undefined {
  const { certificates, keys } = readPem(text ?? '');
  return certificates[0] && keys[0] === certificates[0] ? certificates[0] : undefined;
}

const FOLDER = '/etc/haproxy/certificates';
const haproxies = (d: Deployment) => Object.values(d.hosts).flatMap((h) => h.containers.haproxy ?? []);

/** With one address, the services are behind the internal file. Nothing when the cloud speaks HTTP. */
export const inHttps = ({ deployment }: Pick<CloudState, 'deployment'>) => haproxies(deployment!).some((c) => `${FOLDER}/haproxy-internal.pem` in c.loaded);

/** HAProxy stops at once when one of its files is of no use. */
export const haproxyStarts = (d: Deployment, loaded: Record<string, string>) =>
  Object.entries(loaded).every(([path, sum]) => !path.startsWith(`${FOLDER}/`) || usable(textOf(d, sum)));

/** The certificate that a client of the cloud receives, on the ports of the services. */
export function served({ deployment }: Pick<CloudState, 'deployment'>): string | undefined {
  const container = haproxies(deployment!).find((c) => !c.stopped_at);
  return container && usable(textOf(deployment!, container.loaded[`${FOLDER}/haproxy-internal.pem`]));
}
