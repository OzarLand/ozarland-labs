/**
 * The files of `/etc/netplan`, read as `netplan` reads them. The messages are those of netplan 1.1.2, the one of Ubuntu 24.04.
 * Only cards, bonds and VLANs with IPv4 addresses: the rest is refused in the words of the simulation.
 */
import { LineCounter, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { Node as YamlNode, Pair, YAMLMap } from 'yaml';
import { toNumber } from './ipv4.ts';

export const NETPLAN = '/etc/netplan/';

export interface Definition {
  kind: 'ethernets' | 'bonds' | 'vlans';
  /** With their prefix: `192.0.2.11/24`. */
  addresses: string[];
  gateway?: string;
  mtu?: number;
  /** Of a bond. */
  interfaces?: string[];
  mode?: string;
  /** In milliseconds. `0`: it does not watch its cables. */
  miimon?: number;
  primary?: string;
  /** Of a VLAN. */
  id?: number;
  link?: string;
}

export type Definitions = Record<string, Definition>;

const MODES = ['balance-rr', 'active-backup', 'balance-xor', 'broadcast', '802.3ad', 'balance-tlb', 'balance-alb'];
/** Keys that netplan knows, and that change nothing here. */
const IGNORED = ['dhcp4', 'dhcp6', 'optional', 'link-local', 'accept-ra', 'nameservers', 'critical', 'wakeonlan'];
/** Keys that netplan knows, and that this lab does not play. */
const REFUSED = ['match', 'set-name', 'macaddress', 'gateway4', 'gateway6', 'routing-policy', 'dhcp4-overrides', 'renderer'];
const OWN: Record<Definition['kind'], string[]> = { ethernets: [], bonds: ['interfaces', 'parameters'], vlans: ['id', 'link'] };
const SECTIONS = ['ethernets', 'bonds', 'vlans'];

class Wrong extends Error {}

/** What `netplan` makes of the files, or why it refuses them. They are read in the order of their names. */
export function readNetplan(files: Record<string, string>): { definitions: Definitions } | { error: string } {
  const definitions: Definitions = {};
  /** What can only be checked once everything is read. */
  const later: (() => void)[] = [];
  const paths = Object.keys(files).filter((p) => p.startsWith(NETPLAN) && p.endsWith('.yaml')).sort((a, b) => (a < b ? -1 : 1));
  try {
    for (const path of paths) readFile(path, files[path]!, definitions, later);
    for (const check of later) check();
  } catch (error) {
    if (error instanceof Wrong) return { error: error.message };
    throw error;
  }
  return { definitions };
}

function readFile(path: string, text: string, all: Definitions, later: (() => void)[]): void {
  const lines = text.split('\n');
  const wrong = (kind: string, line: number, column: number, message: string) =>
    new Wrong(`${path}:${line}:${column}: ${kind}: ${message}\n${lines[line - 1] ?? ''}\n${' '.repeat(Math.max(0, column - 1))}^`);
  const tab = lines.findIndex((l) => /^ *\t/.test(l));
  if (tab >= 0) throw wrong('Invalid YAML', tab + 1, lines[tab]!.indexOf('\t') + 1, 'tabs are not allowed for indent:');

  const counter = new LineCounter();
  const document = parseDocument(text, { lineCounter: counter, uniqueKeys: false });
  const at = (node: unknown) => counter.linePos((node as YamlNode | null)?.range?.[0] ?? 0);
  const bad = (node: unknown, message: string) => {
    const { line, col } = at(node);
    return wrong('Error in network definition', line, col, message);
  };
  const [problem] = document.errors;
  if (problem) {
    const { line, col } = problem.linePos?.[0] ?? { line: 1, col: 1 };
    const indentation = /indent|same column|MAP_VALUE|flow/i.test(`${problem.code} ${problem.message}`);
    throw wrong('Invalid YAML', line, col, indentation ? 'inconsistent indentation:' : 'the file cannot be read:');
  }
  const mapping = (node: unknown): [string, unknown, unknown][] => {
    if (!isMap(node)) throw bad(node, 'expected mapping (check indentation)');
    return ((node as YAMLMap).items as Pair[]).map((p) => [String(isScalar(p.key) ? p.key.value : p.key), p.value, p.key]);
  };
  const scalar = (node: unknown): string => {
    if (!isScalar(node)) throw bad(node, 'expected scalar');
    return String(node.value ?? '');
  };
  const sequence = (node: unknown): unknown[] => {
    if (!isSeq(node)) throw bad(node, 'expected sequence');
    return node.items;
  };
  const number = (node: unknown): number => {
    const value = scalar(node);
    if (!/^\d+$/.test(value)) throw bad(node, `invalid unsigned int value '${value}'`);
    return Number(value);
  };
  const absent = (node: unknown, what: string) => new Wrong(`${path}:${at(node).line}: ${what}: not simulated in this lab.`);
  const known = (node: unknown, name: string, missing: string) => later.push(() => {
    if (!(name in all)) throw bad(node, missing);
  });

  if (document.contents === null) return;
  for (const [top, network, key] of mapping(document.contents)) {
    if (top !== 'network') throw bad(key, `unknown key '${top}'`);
    for (const [section, content, sectionKey] of mapping(network)) {
      if (section === 'version') {
        if (scalar(content) !== '2') throw bad(content, `Only version 2 is supported`);
        continue;
      }
      if (section === 'renderer' && scalar(content) === 'networkd') continue;
      if (['renderer', 'bridges', 'wifis', 'tunnels', 'vrfs', 'openvswitch', 'dummy-devices'].includes(section)) throw absent(sectionKey, section);
      if (!SECTIONS.includes(section)) throw bad(sectionKey, `unknown key '${section}'`);
      const kind = section as Definition['kind'];
      for (const [name, body, nameKey] of mapping(content)) {
        const d = (all[name] ??= { kind, addresses: [] });
        // `ens3:` alone is an empty mapping for people, and a scalar for netplan.
        for (const [option, value, optionKey] of mapping(body)) {
          if (IGNORED.includes(option)) {
            if (/^dhcp[46]$/.test(option) && /^(true|yes|on|y)$/i.test(scalar(value))) throw absent(optionKey, 'an address by DHCP');
            continue;
          }
          if (REFUSED.includes(option)) throw absent(optionKey, option);
          if (option === 'mtu') d.mtu = number(value);
          else if (option === 'addresses') {
            for (const item of sequence(value)) {
              const text = scalar(item);
              const [address = '', prefix] = text.split('/');
              if (prefix === undefined) throw bad(item, `address '${text}' is missing /prefixlength`);
              if (Number.isNaN(toNumber(address))) throw bad(item, `malformed address '${text}', must be X.X.X.X/NN or X:X:X:X:X:X:X:X/NN`);
              if (!/^\d+$/.test(prefix) || Number(prefix) > 32) throw bad(item, `invalid prefix length in address '${text}'`);
              if (!d.addresses.includes(text)) d.addresses.push(text);
            }
          } else if (option === 'routes') {
            for (const item of sequence(value)) {
              const route = Object.fromEntries(mapping(item).map(([k, v]) => [k, scalar(v)]));
              if (!route.to || !route.via) throw bad(item, "global unicast route must include both a 'to' and 'via' IP");
              if (!['default', '0.0.0.0/0'].includes(route.to)) throw absent(item, `a route to ${route.to}`);
              d.gateway = route.via;
            }
          } else if (!OWN[kind].includes(option)) throw bad(optionKey, `unknown key '${option}'`);
          else if (option === 'interfaces') {
            d.interfaces = [...(d.interfaces ?? [])];
            for (const item of sequence(value)) {
              const member = scalar(item);
              const other = Object.entries(all).find(([n, o]) => n !== name && o.interfaces?.includes(member))?.[0];
              if (other) throw bad(item, `${name}: interface '${member}' is already assigned to bond ${other}`);
              if (!d.interfaces.includes(member)) d.interfaces.push(member);
              known(item, member, `${name}: interface '${member}' is not defined`);
            }
          } else if (option === 'parameters') {
            for (const [parameter, v, parameterKey] of mapping(value)) {
              if (parameter === 'mode') {
                d.mode = scalar(v);
                if (!MODES.includes(d.mode)) throw bad(v, `unknown bond mode '${d.mode}'`);
              } else if (parameter === 'mii-monitor-interval') {
                const [, count, unit] = /^(\d+)(ms|s)?$/.exec(scalar(v)) ?? [];
                if (!count) throw absent(v, `the interval "${scalar(v)}"`);
                d.miimon = Number(count) * (unit === 's' ? 1000 : 1);
              } else if (parameter === 'primary') {
                d.primary = scalar(v);
                known(v, d.primary, `${name}: interface '${d.primary}' is not defined`);
              } else if (!['up-delay', 'down-delay', 'lacp-rate', 'transmit-hash-policy', 'min-links', 'fail-over-mac-policy', 'primary-reselect-policy'].includes(parameter)) throw bad(parameterKey, `unknown key '${parameter}'`);
            }
          } else if (option === 'id') {
            d.id = number(value);
            if (d.id > 4094) throw bad(value, `${name}: invalid id '${d.id}' (allowed values are 0 to 4094)`);
          } else if (option === 'link') {
            d.link = scalar(value);
            known(value, d.link, `${name}: interface '${d.link}' is not defined`);
          }
        }
        if (kind === 'vlans') later.push(() => {
          if (d.id === undefined) throw bad(nameKey, `${name}: missing 'id' property`);
          if (d.link === undefined) throw bad(nameKey, `${name}: missing 'link' property`);
        });
      }
    }
  }
}
