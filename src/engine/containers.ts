/** The containers that Kolla-Ansible 22.2.0 leaves on a host, with its default services. */
import { md5 } from 'js-md5';
import type { Host } from './types.ts';

/** The last part of the name of an image, without its tag. */
export const shortName = (image: string) => /([^/:]+)(?::[^/:]+)?$/.exec(image)?.[1] ?? image;

/** The whole name of an image, when the settings say nothing of the registry and of the tag. */
export const usualImage = (name: string) => `quay.io/openstack.kolla/${name}:2026.1-ubuntu-noble`;

/** Two builds of an image may have the same name and the same tag, and only this tells one from the other. */
export function imageId(image: string, rebuilt = false): string {
  const seed = `${image.includes('/') ? image : usualImage(image)}${rebuilt ? ' rebuilt' : ''}`;
  return `sha256:${md5(seed)}${md5(`${seed} `)}`;
}

/** `checked`: Docker asks it for its health. */
export type Known = [name: string, image: string, checked: boolean];
const COMMON: Known[] = [
  ['openvswitch_vswitchd', 'openvswitch-vswitchd', true],
  ['openvswitch_db', 'openvswitch-db-server', true],
  ['kolla_toolbox', 'kolla-toolbox', false],
  ['fluentd', 'fluentd', false],
  ['cron', 'cron', false],
];
/** The agents of Neutron on the host of the routers. */
const NETWORK: Known[] = [
  ['neutron_metadata_agent', 'neutron-metadata-agent', true],
  ['neutron_l3_agent', 'neutron-l3-agent', true],
  ['neutron_dhcp_agent', 'neutron-dhcp-agent', true],
  ['neutron_openvswitch_agent', 'neutron-openvswitch-agent', true],
];
/** What each role has with ML2/OVS. A name can differ from the one of its image. */
export const CONTAINERS: Record<Host['role'], Known[]> = {
  compute: [
    ['neutron_openvswitch_agent', 'neutron-openvswitch-agent', true],
    ['nova_compute', 'nova-compute', true],
    ['nova_libvirt', 'nova-libvirt', true],
    ['nova_ssh', 'nova-ssh', true],
    ...COMMON,
  ],
  network: [...NETWORK, ...COMMON],
  // What `enable_openstack_core` brings, with the groups `control`, `network` and `monitoring` on the same host.
  control: [
    ['horizon', 'horizon', true],
    ['heat_engine', 'heat-engine', true],
    ['heat_api_cfn', 'heat-api-cfn', true],
    ['heat_api', 'heat-api', true],
    ...NETWORK,
    ['neutron_periodic_worker', 'neutron-server', true],
    ['neutron_rpc_server', 'neutron-server', true],
    ['neutron_server', 'neutron-server', true],
    ['nova_novncproxy', 'nova-novncproxy', true],
    ['nova_conductor', 'nova-conductor', true],
    ['nova_metadata', 'nova-api', true],
    ['nova_api', 'nova-api', true],
    ['nova_scheduler', 'nova-scheduler', true],
    ['placement_api', 'placement-api', true],
    ['glance_api', 'glance-api', true],
    ['keystone', 'keystone', true],
    ['keystone_fernet', 'keystone-fernet', true],
    ['keystone_ssh', 'keystone-ssh', true],
    ['rabbitmq', 'rabbitmq', true],
    ['memcached', 'memcached', true],
    ['mariadb', 'mariadb-server', true],
    ['keepalived', 'keepalived', false],
    ['proxysql', 'proxysql', true],
    ['haproxy', 'haproxy', true],
    ...COMMON,
  ],
  storage: [
    ['cinder_backup', 'cinder-backup', true],
    ['cinder_volume', 'cinder-volume', true],
    ['iscsid', 'iscsid', false],
    ['tgtd', 'tgtd', false],
    ...COMMON.filter(([name]) => !name.startsWith('openvswitch')),
  ],
};
