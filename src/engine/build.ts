/** Turns the short description of a cloud (`clouds/*.yaml`) into the full state the engine plays. */
import { stableHex, stableId } from './ids.ts';
import type { CloudState, SecurityGroupRule } from './types.ts';

/** What a file of `clouds/` holds. Its shape is checked by `schemas/cloud.schema.json`. */
export interface CloudDescription {
  title: string;
  release: string;
  project: string;
  user: string;
  quota: CloudState['quota'];
  hosts: { name: string; vcpus: number; ram_mb: number; disk_gb: number }[];
  flavors: { name: string; id: string; vcpus: number; ram_mb: number; disk_gb: number }[];
  images: {
    name: string;
    size_mb: number;
    disk_mb: number;
    min_disk_gb?: number;
    min_ram_mb?: number;
    os_distro?: string;
    login?: string;
  }[];
  networks: { name: string; external?: boolean; subnet: { name: string; cidr: string; dns?: string[] } }[];
  routers?: { name: string; external: string; networks: string[] }[];
}

const MIB = 1024 ** 2;

/** Password of the fictional user. It opens nothing but the simulation. */
export const LAB_PASSWORD = 'lab';

export function buildCloud(d: CloudDescription): CloudState {
  const created_at = '2026-04-01T08:00:00Z';
  const project = { id: stableHex(`project ${d.project}`), name: d.project };
  const admin = stableHex('project admin');
  const owner = (external?: boolean) => (external ? admin : project.id);
  const subnetId = (network: string) => stableId(`subnet of ${network}`);
  const networkId = (network: string) => stableId(`network ${network}`);
  const groupId = stableId('security group default');
  const rule = (direction: 'ingress' | 'egress', ethertype: 'IPv4' | 'IPv6'): SecurityGroupRule => ({
    id: stableId(`rule ${direction} ${ethertype}`),
    direction,
    ethertype,
    protocol: null,
    port_range_min: null,
    port_range_max: null,
    remote_ip_prefix: null,
    remote_group_id: direction === 'ingress' ? groupId : null,
  });
  return {
    release: d.release,
    project,
    user: { id: stableHex(`user ${d.user}`), name: d.user, password: LAB_PASSWORD },
    quota: { ...d.quota },
    clock_shift: 0,
    tokens: [],
    images: d.images.map((i) => ({
      id: stableId(`image ${i.name}`),
      name: i.name,
      size: i.size_mb * MIB,
      virtual_size: i.disk_mb * MIB,
      min_disk: i.min_disk_gb ?? 0,
      min_ram: i.min_ram_mb ?? 0,
      disk_format: 'qcow2',
      ...(i.os_distro ? { os_distro: i.os_distro } : {}),
      ...(i.login ? { login: i.login } : {}),
    })),
    flavors: d.flavors.map((f) => ({ id: f.id, name: f.name, vcpus: f.vcpus, ram: f.ram_mb, disk: f.disk_gb })),
    networks: d.networks.map((n) => ({
      id: networkId(n.name),
      name: n.name,
      external: n.external ?? false,
      shared: false,
      mtu: n.external ? 1500 : 1442,
      project_id: owner(n.external),
      created_at,
      description: '',
      admin_state_up: true,
    })),
    subnets: d.networks.map((n) => ({
      id: subnetId(n.name),
      name: n.subnet.name,
      network_id: networkId(n.name),
      cidr: n.subnet.cidr,
      gateway_ip: n.subnet.cidr.replace(/\.\d+\/\d+$/, '.1'),
      enable_dhcp: !n.external,
      dns_nameservers: n.subnet.dns ?? [],
      project_id: owner(n.external),
      created_at,
      description: '',
    })),
    routers: (d.routers ?? []).map((r) => ({
      id: stableId(`router ${r.name}`),
      name: r.name,
      external_network_id: networkId(r.external),
      subnet_ids: r.networks.map(subnetId),
      project_id: project.id,
      created_at,
    })),
    ports: [],
    security_groups: [
      {
        id: groupId,
        name: 'default',
        description: 'Default security group',
        project_id: project.id,
        created_at,
        rules: [rule('egress', 'IPv4'), rule('egress', 'IPv6'), rule('ingress', 'IPv4'), rule('ingress', 'IPv6')],
      },
    ],
    keypairs: [],
    servers: [],
    hosts: d.hosts.map((h) => ({ name: h.name, vcpus: h.vcpus, ram: h.ram_mb, disk: h.disk_gb, enabled: true })),
  };
}
