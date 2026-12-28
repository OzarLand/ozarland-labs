/** Identifiers: random ones for what the learner creates, stable ones for what the lab provides. */
import { md5 } from 'js-md5';

/** An identifier that is always the same for the same text, so that a lab looks alike each time it starts. */
export function stableId(text: string): string {
  const h = md5(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
}

/** A project or user identifier: 32 characters without dashes, as Keystone writes them. */
export function stableHex(text: string): string {
  return md5(text);
}

export function newId(): string {
  return crypto.randomUUID();
}

/** A network card address with the prefix that Neutron uses. */
export function newMac(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  return ['fa:16:3e', ...Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))].join(':');
}

export function stableMac(text: string): string {
  return ['fa:16:3e', ...md5(text).match(/../g)!.slice(0, 3)].join(':');
}
