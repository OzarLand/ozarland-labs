/** A simple picture of the cloud, with names instead of identifiers. The checks and the map of the page read it. */
import { BACKUPS, RESERVED, hasRead, setting, wantedForCompute } from '../engine/deployed.ts';
import { RESERVED_RAM, domains, helperRuns, plugsNow, serviceUp } from '../engine/hosts.ts';
import { CURRENT, RENEWED, served } from '../engine/certificates.ts';
import { portOf } from '../engine/frontends.ts';
import { endpoints, glanceEnters, isServed } from '../engine/services.ts';
import { lacksForVolumes } from '../engine/volumes.ts';
import { deployView } from './deploy-files.ts';
import type { DeployView, Files } from './deploy-files.ts';
import type { CloudState, DeployedContainer, Host, Port } from '../engine/types.ts';
import { serverStatus } from '../engine/compute.ts';
import { agentAlive, kindsOf } from '../engine/agents.ts';
import { computes } from '../engine/placement.ts';
import { CONTAINERS } from '../engine/containers.ts';
import { healthOf } from '../engine/health.ts';
import { cablesOfNetwork } from '../engine/switches.ts';
import { ROUTER_GATEWAY, interfacesOf } from '../engine/network.ts';
import { clusterView } from '../engine/cluster.ts';
import type { ClusterView } from '../engine/cluster.ts';
import { isHealthy } from '../engine/hardware.ts';
import { nodeView } from '../engine/node.ts';
import type { NodeView } from '../engine/node.ts';
import { countsRight } from '../engine/placement.ts';
import { servesNewPorts } from '../engine/dhcp.ts';
import { believes, networkMtu } from '../engine/mtu.ts';
import { HOME_ADDRESS, doors, downloads, reach } from '../engine/path.ts';

export interface CloudView {
  keypair: { name: string }[];
  server: {
    name: string;
    status: string;
    image: string;
    flavor: string;
    ram_mb: number;
    key: string;
    /** Its public key is on its disk: the learner can log in with the private one. */
    accepts_key: boolean;
    networks: string[];
    addresses: string[];
    floating_ips: string[];
    has_floating_ip: boolean;
    /** What answers from the learner's computer, through a floating IP or on a provider network: `icmp`, `tcp/22`. */
    reachable: string[];
    /** What its security groups let in: from anyone, from the learner's computer, from another VM of the project (`shop tcp/22`). */
    lets_in_world: string[];
    lets_in_home: string[];
    lets_in_vm: string[];
    /** It fetches a file from the Internet, by the name of the machine that holds it. */
    downloads: boolean;
    /** What it believes of the size of a packet: the MTU that came with its address. */
    mtu: number;
    security_groups: string[];
    fault: string;
    /** Nova is in charge of it: the service of its host is up. */
    managed: boolean;
    host: string;
    /** It stopped running, or lost its network because of its host, at least once since the start. */
    interrupted: boolean;
  }[];
  /** `dhcp`: a VM created now would get its address. `cable`: the networks of the real world where its packets arrive, on a cloud with Kolla-Ansible. */
  network: { name: string; external: boolean; dhcp_hosts: string[]; subnets: string[]; dhcp: boolean; cable: string; mtu: number }[];
  subnet: { name: string; network: string; cidr: string; dhcp: boolean }[];
  /** `external` is the network of the gateway; `networks` are those plugged in on the inside. */
  /** `answers`: its address outside answers to ping. */
  /** `host`: with several control hosts, the one that carries it. */
  router: { name: string; host: string; external: string; networks: string[]; subnets: string[]; answers: boolean }[];
  /** `server` has it for Cinder, `in_vm` for the hypervisor. */
  volume: { name: string; status: string; size: number; server: string; in_vm: string }[];
  floating_ip: { name: string; network: string; server: string }[];
  security_group: { name: string }[];
  /** What the project holds, by names in one line: the check of a lab where something must go away. */
  project: { name: string; servers: string; volumes: string; floating_ips: string; networks: string; routers: string; security_groups: string }[];
  /** Compute hosts, which only the administrator sees. `counted_right`: Placement counts there the VMs that are there. `restarted`: containers, besides the main one. */
  host: ({
    name: string;
    power: 'on' | 'off';
    /** What Neutron, on this host, gives to a new network of a project. */
    new_mtu: number;
    enabled: boolean;
    service: 'up' | 'down';
    ran_twice: boolean;
    clean_restart: boolean;
    counted_right: boolean;
    restarted: string[];
    /** The VMs that its hypervisor has, whatever Nova says. */
    guests: string[];
    /** A VM created there now would be plugged into its network. */
    plugs: boolean;
    /** What its nova-compute keeps for the host, as it told Placement. */
    reserved_ram_mb: number;
    /** What the files of the deploy host give to it: the next run of Kolla-Ansible brings this value. `0` without `kolla-ansible`. */
    kolla_reserved_ram_mb: number;
    /** Nova refused a value of its file there, at least once since the start. */
    refused_value: boolean;
    /** Its nova-compute restarted in a run of its own, before those of the other compute hosts. */
    led: boolean;
    /** The bridges that Kolla-Ansible made, with their cards: `br-ex:ens4`. */
    bridges: string;
    /** Its Open vSwitch agent speaks to Neutron. */
    network_agent: 'up' | 'down';
    /** Glance has a password in the database that is not the one of the first deployment, and enters with it. */
    glance_renewed: boolean;
    /** `kolla-ansible` restarted something else than nova-compute. */
    disturbed: boolean;
    /** A new server, where nothing is installed. */
    bare: boolean;
    /** Ansible has already spoken to it. */
    reached: boolean;
    docker: boolean;
    /** Every container of its role is there. */
    complete: boolean;
    /** Containers, by their names in one line: those that started since the lab did, and those that are stopped or unhealthy. */
    touched: string;
    /** In a lab with a registry: those whose image is not of the last delivery. */
    older: string;
    /** Those that have not read the files of the server yet: they will at their next start. */
    behind: string;
    /** Those that never restarted. */
    kept: string[];
    sick: string;
    /** Containers that run the new build of their image, and those with "debug = True". */
    renewed: string[];
    /** `nova` and `neutron`, when they have this host in their lists. */
    in_lists: string[];
    /** On the control host: the certificate that a client of the cloud receives. `renewed` is the one that has just come. */
    certificate: '' | 'current' | 'renewed';
    /** Containers that restarted, apart from HAProxy and ProxySQL: these two go together, and only the APIs notice. */
    touched_behind: string;
    /** What is left of Heat there: its containers, stopped or not, and its doors in HAProxy. */
    heat: string;
    /** On the control host: the port where the dashboard answers. `0`: nowhere. */
    dashboard_port: number;
    /** The volume group on its second disk. */
    volume_group: string;
    /** Cinder answers, and a VM there can take a volume. */
    takes_volumes: boolean;
    /** Containers that nobody stopped. */
    running: number;
    /** Full backups of the database on its disk. */
    backups: number;
    /** The first of them is older than each new container of the cloud. */
    backed_up_first: boolean;
    debugs: string[];
    /** How many a first deployment has put there. */
    containers: number;
    /** `running`: something keeps its clock right. */
    clock: string;
    role: string;
    ram_mb: number;
    /** The machine itself, in the labs that look at it: its number, no part that fails, what was changed in it. */
    serial: string;
    healthy: boolean;
    work: string[];
    /** Lines in the log of its BMC that speak of a part. */
    warnings: number;
    /** It has left the server room. */
    retired: boolean;
    /** The deploy host may log in: it knows the keys of its system. */
    known: boolean;
  } & NodeView)[];
  /** The computer of the learner, in a lab with Kolla-Ansible. */
  deploy: DeployView[];
  /** What the control hosts hold together, when there are several. Its name is `control`. */
  control: ClusterView[];
}

function isComplete({ deployment }: CloudState, { name, role }: Host): boolean {
  const place = deployment?.hosts[name];
  return !place?.bare || CONTAINERS[role].every(([container]) => container in place.containers);
}

function containersOf(state: CloudState, host: Host, now: number) {
  const { deployment } = state;
  const all = Object.entries(deployment?.hosts[host.name]?.containers ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const those = (test: (c: DeployedContainer, name: string) => boolean) => all.filter(([name, c]) => test(c, name)).map(([name]) => name);
  return {
    touched: those((c) => c.started_at !== null).join(' '),
    older: those((c) => Boolean(deployment!.registry) && !c.image_name?.endsWith(`:${deployment!.registry!.tags.at(-1)}`)).join(' '),
    behind: those((c, name) => !hasRead(deployment!, host.name, name, c)).join(' '),
    kept: those((c) => c.started_at === null),
    touched_behind: those((c, name) => c.started_at !== null && name !== 'haproxy' && name !== 'proxysql').join(' '),
    sick: those((c, name) => {
      const { running, health } = healthOf(state, host, name, c.checked ?? false, now);
      return !running || health === 'unhealthy';
    }).join(' '),
    renewed: those((c) => c.rebuilt === true),
    debugs: those((c) => Object.values(c.loaded).some((sum) => /^true$/i.test(setting(deployment!.texts[sum] ?? '', 'DEFAULT', 'debug') ?? ''))),
  };
}

const backupsOf = ({ deployment }: CloudState, host: string) => Object.keys(deployment?.hosts[host]?.files ?? {}).filter((f) => f.startsWith(BACKUPS) && f.endsWith('.gz'));

/** The name of a backup ends with the second when it started. */
function backedUpFirst(state: CloudState, host: string): boolean {
  const first = Math.min(...backupsOf(state, host).map((f) => Number(/-(\d+)\.qp/.exec(f)?.[1]) * 1000));
  const changes = Object.values(state.deployment?.hosts ?? {}).flatMap((h) => Object.values(h.containers).flatMap((c) => c.created_at ?? []));
  return Number.isFinite(first) && changes.every((at) => at >= first);
}

/** What `tools/kolla-start.ts` writes in `passwords.yml`. */
const FIRST_GLANCE = 'lab_glance_database_password';

/** One run restarts all its hosts in a second or two. */
const SAME_RUN = 4000;
function restartedFirst({ deployment, hosts }: CloudState, host: Host): boolean {
  const startOf = (h: Host) => deployment?.hosts[h.name]?.containers.nova_compute?.started_at;
  const mine = startOf(host);
  return Boolean(mine) && hosts.filter((h) => h !== host && h.role === 'compute').every((h) => (startOf(h) ?? Infinity) > mine! + SAME_RUN);
}

/** An address of the Internet that no lab gives. */
const STRANGER = '192.0.2.200';

const names = (items: { name: string }[]) => items.map((i) => i.name).sort().join(' ');

export type Resource = keyof CloudView;

/** `files`: those of the learner's computer, which count when it is the deploy host. */
export function viewOf(state: CloudState, files: Files = {}, now = Date.now() + state.clock_shift): CloudView {
  const project = state.projects[0]!.id;
  const own = <T extends { project_id: string }>(items: T[]) => items.filter((i) => i.project_id === project);
  const networkName = (id: string | null) => state.networks.find((n) => n.id === id)?.name ?? '';
  const floatingOf = (port: Port) => state.floating_ips.filter((f) => f.port_id === port.id).map((f) => f.address);
  return {
    keypair: state.keypairs.filter((k) => k.user_id === state.users[0]!.id).map((k) => ({ name: k.name })),
    server: own(state.servers)
      .filter((s) => s.task?.name !== 'delete')
      .map((s) => {
        const ports = state.ports.filter((p) => p.device_id === s.id);
        const flavor = state.flavors.find((f) => f.id === s.flavor_id);
        const floating_ips = ports.flatMap(floatingOf);
        // On a provider network, its own address is known outside.
        const direct = ports.filter((p) => state.networks.some((n) => n.id === p.network_id && n.physical_network)).flatMap((p) => p.fixed_ips.map((f) => f.ip_address));
        const answers = (ask: (ip: string) => string) => [...floating_ips, ...direct].some((ip) => ask(ip) === 'answer');
        return {
          name: s.name,
          status: serverStatus(s),
          image: state.images.find((i) => i.id === s.image_id)?.name ?? '',
          flavor: flavor?.name ?? '',
          ram_mb: flavor?.ram ?? 0,
          key: s.key_name ?? '',
          accepts_key: s.key_installed,
          networks: ports.map((p) => networkName(p.network_id)),
          addresses: ports.flatMap((p) => p.fixed_ips.map((f) => f.ip_address)),
          floating_ips,
          has_floating_ip: floating_ips.length > 0,
          reachable: [
            ...(answers((ip) => reach(state, ip, 'icmp', undefined, now)) ? ['icmp'] : []),
            ...(answers((ip) => reach(state, ip, 'tcp', 22, now)) ? ['tcp/22'] : []),
          ],
          lets_in_world: ports.flatMap((p) => doors(state, p, STRANGER)),
          lets_in_home: ports.flatMap((p) => doors(state, p, HOME_ADDRESS)),
          lets_in_vm: ports.flatMap((p) =>
            own(state.ports).flatMap((other) => {
              const neighbour = state.servers.find((v) => v.id === other.device_id && v.id !== s.id);
              return neighbour ? doors(state, p, other).map((door) => `${neighbour.name} ${door}`) : [];
            }),
          ),
          downloads: downloads(state, s, now),
          mtu: believes(state, s),
          security_groups: s.security_groups,
          fault: s.fault?.message ?? '',
          managed: state.hosts.some((h) => h.name === s.host && serviceUp(h, now)),
          host: s.host ?? '',
          interrupted: s.interrupted,
        };
      }),
    network: state.networks
      .filter((n) => n.external || n.shared || n.project_id === project)
      .map((n) => ({
        name: n.name,
        external: n.external,
        subnets: state.subnets.filter((s) => s.network_id === n.id).map((s) => s.cidr),
        dhcp: servesNewPorts(state, n.id, now),
        dhcp_hosts: state.cluster?.dhcp[n.id]?.hosts ?? [],
        cable: cablesOfNetwork(state, n).join(' '),
        mtu: n.mtu,
      })),
    subnet: own(state.subnets).map((s) => ({
      name: s.name,
      network: networkName(s.network_id),
      cidr: s.cidr,
      dhcp: s.enable_dhcp,
    })),
    router: own(state.routers).map((r) => {
      const inside = interfacesOf(state, r);
      const subnets = inside.flatMap((p) => p.fixed_ips.map((f) => state.subnets.find((s) => s.id === f.subnet_id)!));
      return {
        name: r.name,
        host: state.cluster?.routers[r.id]?.host ?? '',
        external: networkName(r.external_network_id),
        networks: inside.map((p) => networkName(p.network_id)),
        subnets: subnets.map((s) => s.name),
        answers: state.ports.some((p) => p.device_id === r.id && p.device_owner === ROUTER_GATEWAY && p.fixed_ips.some((f) => reach(state, f.ip_address, 'icmp', undefined, now) === 'answer')),
      };
    }),
    floating_ip: own(state.floating_ips).map((f) => {
      const port = state.ports.find((p) => p.id === f.port_id);
      return {
        name: f.address,
        network: networkName(f.network_id),
        server: state.servers.find((s) => s.id === port?.device_id)?.name ?? '',
      };
    }),
    volume: own(state.volumes).map((v) => {
      const holder = state.attachments.find((a) => a.volume_id === v.id && a.status === 'attached')?.server_id;
      return {
        name: v.name,
        status: v.status,
        size: v.size,
        server: state.servers.find((s) => s.id === holder)?.name ?? '',
        in_vm: state.servers.filter((s) => s.disks.some((d) => d.volume_id === v.id)).map((s) => s.name).join(' '),
      };
    }),
    security_group: own(state.security_groups).map((g) => ({ name: g.name })),
    project: [
      {
        name: state.projects[0]!.name,
        servers: names(own(state.servers)),
        volumes: names(own(state.volumes)),
        floating_ips: own(state.floating_ips).map((f) => f.address).sort().join(' '),
        networks: names(own(state.networks)),
        routers: names(own(state.routers)),
        security_groups: names(own(state.security_groups)),
      },
    ],
    deploy: state.deployment ? [deployView(state, files)] : [],
    control: state.cluster ? [clusterView(state, now)] : [],
    host: state.hosts.map((h) => ({
      name: h.name,
      ...nodeView(state, h, now),
      power: h.power === 'on' ? 'on' : 'off',
      enabled: h.enabled,
      service: serviceUp(h, now) ? 'up' : 'down',
      ran_twice: h.ran_twice,
      clean_restart: h.clean_restart,
      counted_right: countsRight(state, h),
      guests: domains(state, h).map(({ id }) => [...state.servers, ...h.leftovers].find((s) => s.id === id)!.name),
      plugs: plugsNow(h, now),
      reserved_ram_mb: h.reserved_ram,
      refused_value: h.log.some((l) => l.text.startsWith('Error updating resources for node')),
      led: restartedFirst(state, h),
      kolla_reserved_ram_mb: state.deployment && h.role === 'compute' ? Number(wantedForCompute(files, h.name, RESERVED) ?? RESERVED_RAM) : 0,
      bridges: Object.entries(state.deployment?.hosts[h.name]?.bridges ?? {}).map(([b, cards]) => `${b}:${cards.join('+')}`).sort().join(' '),
      glance_renewed: h.role === 'control' && (state.deployment?.database_users?.glance ?? FIRST_GLANCE) !== FIRST_GLANCE && glanceEnters(state),
      new_mtu: state.deployment?.in_service ? networkMtu(state, {}) : 0,
      network_agent: agentAlive(state, h, now) ? 'up' : 'down',
      role: h.role,
      ram_mb: h.ram,
      serial: h.hardware?.serial ?? '',
      healthy: isHealthy(h),
      work: h.hardware?.work ?? [],
      warnings: h.hardware?.events.filter((e) => e.at <= now && !e.sensor.startsWith('Event Logging')).length ?? 0,
      retired: h.away === 'retired',
      known: !h.ssh_key,
      in_lists: [...(computes(state).includes(h) ? ['nova'] : []), ...(kindsOf(h, now).length ? ['neutron'] : [])],
      heat: Object.keys(state.deployment?.hosts[h.name]?.containers ?? {}).filter((n) => n.startsWith('heat_')).sort().concat(h.role === 'control' ? ['heat_api_front', 'heat_api_cfn_front'].filter((f) => portOf(state, f)) : []).join(' '),
      dashboard_port: h.role === 'control' && 'horizon' in (state.deployment?.hosts[h.name]?.containers ?? {}) ? (portOf(state, 'horizon_front') ?? 0) : 0,
      certificate: h.role !== 'control' || !state.deployment ? '' : ({ [CURRENT]: 'current', [RENEWED]: 'renewed' } as const)[served(state) ?? ''] ?? '',
      volume_group: state.deployment?.hosts[h.name]?.disks?.find((d) => d.group)?.group ?? '',
      takes_volumes: h.role === 'compute' && Boolean(state.deployment?.in_service && 'volume' in (endpoints(state) ?? {}) && isServed(state, 'volume')) && !lacksForVolumes(state, h.name).length,
      running: Object.values(state.deployment?.hosts[h.name]?.containers ?? {}).filter((c) => !c.stopped_at).length,
      backups: backupsOf(state, h.name).length,
      backed_up_first: backedUpFirst(state, h.name),
      bare: state.deployment?.hosts[h.name]?.bare ?? false,
      reached: state.deployment?.hosts[h.name]?.reached ?? false,
      complete: isComplete(state, h),
      containers: Object.keys(state.deployment?.hosts[h.name]?.containers ?? {}).length,
      docker: state.deployment?.hosts[h.name]?.docker ?? true,
      clock: state.deployment?.hosts[h.name]?.clock ?? 'running',
      disturbed: Object.entries(state.deployment?.hosts[h.name]?.containers ?? {}).some(([n, c]) => n !== 'nova_compute' && c.started_at !== null),
      ...containersOf(state, h, now),
      restarted: Object.entries(h.helpers).filter(([, c]) => c.restarted && helperRuns(c, now)).map(([n]) => n),
    })),
  };
}
