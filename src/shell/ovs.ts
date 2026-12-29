/** `ovs-vsctl` in the container of Open vSwitch, for what a person looks at: the bridges, their cards and the tunnels. */
import { hostAddress } from '../engine/hosts.ts';
import { stableId } from '../engine/ids.ts';
import { DHCP_PORT, ROUTER_GATEWAY, ROUTER_INTERFACE } from '../engine/network.ts';
import { AGENT, bridgesOf, carrier, mappingsOf } from '../engine/switches.ts';
import type { CloudState, Host, Port } from '../engine/types.ts';
import type { Machine } from './host-tools.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';

interface Plug {
  name: string;
  type?: string;
  options?: string;
  tag?: number;
}

/** The ports that a host carries: those of its VMs, and on the network host those of the routers and of the DHCP service. */
function portsOf(state: CloudState, host: Host): Port[] {
  const here = state.servers.filter((s) => s.host === host.name).map((s) => s.id);
  const central = [DHCP_PORT, ROUTER_GATEWAY, ROUTER_INTERFACE];
  const { cluster: c } = state;
  if (c && host.role === 'control') return state.ports.filter((p) => (p.device_owner === DHCP_PORT ? c.dhcp[p.network_id]?.hosts.includes(host.name) : central.includes(p.device_owner) && c.routers[p.device_id]?.host === host.name));
  return state.ports.filter((p) => (carrier(state) === host ? central.includes(p.device_owner) : here.includes(p.device_id)));
}

/** The names that Neutron gives to a port: with the hybrid firewall, a VM is behind `qvo`. */
function cardName(p: Port): string {
  const prefix = p.device_owner === DHCP_PORT ? 'tap' : p.device_owner === ROUTER_GATEWAY ? 'qg-' : p.device_owner === ROUTER_INTERFACE ? 'qr-' : 'qvo';
  return prefix + p.id.slice(0, 11);
}

/** `vxlan-` and the address of the other side, in hexadecimal. */
const tunnel = (address: string) => `vxlan-${address.split('.').map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;

export function bridges(state: CloudState, host: Host): Record<string, Plug[]> {
  const ports = portsOf(state, host);
  const own = new Set(ports.map((p) => p.network_id));
  const tags = [...own];
  const mapped = state.deployment!.hosts[host.name]!.containers[AGENT]?.failing_since === undefined ? mappingsOf(state, host.name).map(([, b]) => b) : [];
  // With `l2_population`, a tunnel goes only to the servers that have a port on one of the same networks.
  const others = state.hosts.filter((h) => h !== host && portsOf(state, h).some((p) => own.has(p.network_id) && !state.networks.find((n) => n.id === p.network_id)?.physical_network));
  const mine = hostAddress(state, host);
  return {
    'br-int': [
      { name: 'br-int', type: 'internal' },
      { name: 'patch-tun', type: 'patch', options: '{peer=patch-int}' },
      ...mapped.map((b) => ({ name: `int-${b}`, type: 'patch', options: `{peer=phy-${b}}` })),
      ...ports.map((p) => ({ name: cardName(p), tag: tags.indexOf(p.network_id) + 1, ...(/^q[rg]-|^tap/.test(cardName(p)) ? { type: 'internal' } : {}) })),
    ],
    'br-tun': [
      { name: 'br-tun', type: 'internal' },
      { name: 'patch-int', type: 'patch', options: '{peer=patch-tun}' },
      ...others.map((h) => ({
        name: tunnel(hostAddress(state, h)),
        type: 'vxlan',
        options: `{df_default="true", egress_pkt_mark="0", in_key=flow, local_ip="${mine}", out_key=flow, remote_ip="${hostAddress(state, h)}"}`,
      })),
    ],
    ...Object.fromEntries(
      Object.entries(bridgesOf(state, host.name)).map(([name, cards]) => [
        name,
        [{ name, type: 'internal' }, ...(mapped.includes(name) ? [{ name: `phy-${name}`, type: 'patch', options: `{peer=int-${name}}` }] : []), ...cards.map((card) => ({ name: card }))],
      ]),
    ),
  };
}

export async function vsctl(args: string[], { state, host, act }: Machine): Promise<ToolResult> {
  const [command = '', name = '', ...rest] = args;
  const all = bridges(state, host);
  if (command === 'list-br' && !name) return out(Object.keys(all).sort().map((b) => `${b}\n`).join(''));
  if (['list-ports', 'port-to-br'].includes(command) && name && !rest.length) {
    if (command === 'port-to-br') {
      const found = Object.entries(all).find(([b, plugs]) => plugs.some((p) => p.name === name && p.name !== b))?.[0];
      return found ? out(`${found}\n`) : fail(`ovs-vsctl: no port named ${name}`, 1);
    }
    if (!all[name]) return fail(`ovs-vsctl: no bridge named ${name}`, 1);
    return out(all[name].filter((p) => p.name !== name).map((p) => `${p.name}\n`).sort().join(''));
  }
  // A card only. The ports that Neutron made are not simulated one by one.
  if (command === 'del-port') {
    const [bridge, card] = rest.length ? [name, rest[0]!] : [undefined, name];
    const found = Object.entries(bridgesOf(state, host.name)).find(([, cards]) => cards.includes(card))?.[0];
    if (bridge && !all[bridge]) return fail(`ovs-vsctl: no bridge named ${bridge}`, 1);
    if (found && (!bridge || bridge === found)) {
      await act('card-unplug', card);
      return out('');
    }
    if (found) return fail(`ovs-vsctl: bridge ${bridge} does not have a port ${card}`, 1);
    if (!Object.values(all).some((plugs) => plugs.some((p) => p.name === card))) return fail(`ovs-vsctl: no port named ${card}`, 1);
  }
  if (command !== 'show' || name) return fail(`ovs-vsctl ${args.join(' ')}: not simulated. Here, ovs-vsctl only knows: show, list-br, list-ports BRIDGE, port-to-br PORT, and del-port BRIDGE CARD.`, 1);
  const lines = [stableId(`ovs ${host.name}`)];
  for (const [bridge, plugs] of Object.entries(all)) {
    lines.push(`    Bridge ${bridge}`);
    for (const p of plugs) {
      lines.push(`        Port ${p.name}`);
      if (p.tag) lines.push(`            tag: ${p.tag}`);
      lines.push(`            Interface ${p.name}`);
      if (p.type) lines.push(`                type: ${p.type}`);
      if (p.options) lines.push(`                options: ${p.options}`);
    }
  }
  return out(`${lines.join('\n')}\n`);
}
