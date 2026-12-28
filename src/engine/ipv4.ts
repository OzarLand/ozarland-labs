/** The little IPv4 arithmetic that subnets need. */

export function toNumber(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return NaN;
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

export function toText(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export interface Range {
  first: number;
  last: number;
  prefix: number;
}

/** The first and last addresses of a block such as 10.0.0.0/24, or null when it is not one. */
export function parseCidr(cidr: string): Range | null {
  const match = /^([\d.]+)\/(\d{1,2})$/.exec(cidr);
  if (!match) return null;
  const prefix = Number(match[2]);
  const base = toNumber(match[1]!);
  if (Number.isNaN(base) || prefix > 32) return null;
  const size = 2 ** (32 - prefix);
  const first = Math.floor(base / size) * size;
  return { first, last: first + size - 1, prefix };
}

export function overlaps(a: Range, b: Range): boolean {
  return a.first <= b.last && b.first <= a.last;
}
