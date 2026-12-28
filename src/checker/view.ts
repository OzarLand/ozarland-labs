/** A simple picture of the cloud, with names instead of identifiers. The checks and the map of the page read it. */
import type { CloudState } from '../engine/types.ts';
import { serverStatus } from '../engine/compute.ts';

export interface CloudView {
  keypair: { name: string }[];
  server: {
    name: string;
    status: string;
    image: string;
    flavor: string;
    key: string;
    networks: string[];
    addresses: string[];
    security_groups: string[];
    fault: string;
  }[];
  network: { name: string; external: boolean; subnets: string[] }[];
  subnet: { name: string; network: string; cidr: string; dhcp: boolean }[];
}

export type Resource = keyof CloudView;

export function viewOf(state: CloudState): CloudView {
  const networkName = (id: string) => state.networks.find((n) => n.id === id)?.name ?? '';
  return {
    keypair: state.keypairs.map((k) => ({ name: k.name })),
    server: state.servers
      .filter((s) => s.task?.name !== 'delete')
      .map((s) => {
        const ports = state.ports.filter((p) => p.device_id === s.id);
        return {
          name: s.name,
          status: serverStatus(s),
          image: state.images.find((i) => i.id === s.image_id)?.name ?? '',
          flavor: state.flavors.find((f) => f.id === s.flavor_id)?.name ?? '',
          key: s.key_name ?? '',
          networks: ports.map((p) => networkName(p.network_id)),
          addresses: ports.flatMap((p) => p.fixed_ips.map((f) => f.ip_address)),
          security_groups: s.security_groups,
          fault: s.fault?.message ?? '',
        };
      }),
    network: state.networks.map((n) => ({
      name: n.name,
      external: n.external,
      subnets: state.subnets.filter((s) => s.network_id === n.id).map((s) => s.cidr),
    })),
    subnet: state.subnets.map((s) => ({
      name: s.name,
      network: networkName(s.network_id),
      cidr: s.cidr,
      dhcp: s.enable_dhcp,
    })),
  };
}
