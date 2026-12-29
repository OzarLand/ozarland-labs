/** The state of a fictional cloud. Plain data: it can be copied, saved and restored as JSON. */
import type { StorageArray } from './array.ts';
import type { Ceph } from './ceph.ts';
import type { Fault, Spare } from './hardware.ts';
import type { Node } from './node.ts';

export interface Image {
  id: string;
  name: string;
  /** Size of the file, in bytes. */
  size: number;
  /** Size of the disk inside the file, in bytes. */
  virtual_size: number;
  min_disk: number;
  min_ram: number;
  disk_format: string;
  os_distro?: string;
  /** What the console prints when a VM boots from this image. */
  login?: string;
  /** The system inside, when it is not a property of the image. */
  system?: string;
  /** The learner is making it: `queued` until its file comes. */
  status?: 'queued' | 'active';
  visibility?: string;
  owner?: string;
  created_at?: string;
  /** Where Glance keeps its file, when the lab has Ceph. */
  store?: 'file' | 'rbd';
  /** What its maker wrote on it. */
  properties?: Record<string, string>;
}

export interface Flavor {
  id: string;
  name: string;
  vcpus: number;
  ram: number;
  disk: number;
}

export interface Network {
  id: string;
  name: string;
  external: boolean;
  shared: boolean;
  mtu: number;
  /** A flat network, or a VLAN, on this physical network. Only in a cloud deployed with Kolla-Ansible. */
  physical_network?: string;
  vlan?: number;
  /** The cables where the agent of the network host has plugged it, by their names (`switches.ts`). */
  cables?: string[];
  /** Project that owns the network. */
  project_id: string;
  created_at: string;
  description: string;
  admin_state_up: boolean;
}

export interface Subnet {
  id: string;
  name: string;
  network_id: string;
  cidr: string;
  gateway_ip: string | null;
  enable_dhcp: boolean;
  dns_nameservers: string[];
  /** The addresses that Neutron may give. Without it, all of them. */
  pools?: { start: string; end: string }[];
  project_id: string;
  created_at: string;
  description: string;
}

/** Its gateway and its interfaces are ports, whose `device_id` is the router. */
export interface Router {
  id: string;
  name: string;
  description: string;
  admin_state_up: boolean;
  external_network_id: string | null;
  /** Its VMs without a floating IP go out with the address of the router. */
  enable_snat: boolean;
  project_id: string;
  created_at: string;
}

export interface FloatingIp {
  id: string;
  address: string;
  network_id: string;
  port_id: string | null;
  fixed_ip: string | null;
  router_id: string | null;
  description: string;
  project_id: string;
  created_at: string;
}

export interface Port {
  id: string;
  name: string;
  network_id: string;
  mac_address: string;
  fixed_ips: { subnet_id: string; ip_address: string }[];
  device_id: string;
  device_owner: string;
  status: 'ACTIVE' | 'DOWN' | 'BUILD';
  security_group_ids: string[];
  /** The DHCP service knows it, and answers it. */
  served: boolean;
  project_id: string;
  created_at: string;
}

export interface SecurityGroupRule {
  id: string;
  direction: 'ingress' | 'egress';
  ethertype: 'IPv4' | 'IPv6';
  protocol: string | null;
  port_range_min: number | null;
  port_range_max: number | null;
  remote_ip_prefix: string | null;
  remote_group_id: string | null;
  description: string;
  created_at: string;
}

export interface SecurityGroup {
  id: string;
  name: string;
  description: string;
  project_id: string;
  created_at: string;
  rules: SecurityGroupRule[];
}

export interface Keypair {
  name: string;
  public_key: string;
  fingerprint: string;
  type: 'ssh';
  user_id: string;
  created_at: string;
}

/** `resized`: moved while it was off, or resized. Nova waits for a confirmation. */
export type VmState = 'building' | 'active' | 'stopped' | 'error' | 'resized';

/** Work in progress on a VM: at `next_at` (simulated milliseconds) its step takes effect. */
export interface Task {
  name: 'create' | 'delete' | 'start' | 'stop' | 'reboot' | 'evacuate' | 'live-migrate' | 'migrate' | 'confirm' | 'revert';
  step: 'schedule' | 'plug' | 'finish';
  /** Hosts that failed to build this VM. */
  tried?: string[];
  started_at: number;
  next_at: number;
  /** A hard reboot builds the VM again. */
  hard?: boolean;
  /** The host that does the work, when it is not the host of the VM: a move. */
  host?: string;
  /** The record of a move. */
  migration_id?: number;
  /** A block migration was asked for. */
  block?: boolean;
  /** The work also needs `cinder-volume`, and gives up at this time. */
  deadline?: number;
}

/** Amounts of the resources that Placement counts. */
export interface Resources {
  VCPU: number;
  MEMORY_MB: number;
  DISK_GB?: number;
}

/** What a consumer, a VM or a move, holds on each host. It stands as long as Nova writes nothing new for it. */
export interface Allocation {
  consumer: string;
  /** What Nova had written, when this took its place. */
  base: string;
  held: Record<string, Resources>;
}

/** One line of `openstack server migration list`. */
export interface Migration {
  id: number;
  uuid: string;
  server_id: string;
  type: 'live-migration' | 'migration' | 'evacuation';
  status: string;
  source: string;
  dest: string | null;
  /** Why it failed. The list of the moves does not show it. */
  reason?: string;
  flavor_id: string;
  user_id: string;
  project_id: string;
  created_at: number;
  updated_at: number;
}

/** One line of `openstack server event list`. */
export interface Action {
  request_id: string;
  action: string;
  start_time: number;
  updated_at: number;
  message: string | null;
  /** For the actions whose event is shown: `null` until it ends. */
  result?: 'Success' | 'Error' | null;
}

export interface Server {
  id: string;
  name: string;
  project_id: string;
  user_id: string;
  image_id: string;
  flavor_id: string;
  key_name: string | null;
  security_groups: string[];
  /** Networks asked for at creation; the ports are made while the VM is built. */
  network_ids: string[];
  vm_state: VmState;
  task: Task | null;
  host: string | null;
  fault: { code: number; message: string; created: string } | null;
  created_at: number;
  updated_at: number;
  launched_at: number | null;
  metadata: Record<string, string>;
  /** What it was before a cold migration, which it becomes again. */
  resized_from: 'active' | 'stopped' | null;
  /** It stopped running, or lost its network because of its host, at least once since the start of the lab. */
  interrupted: boolean;
  /** It received its address by DHCP when it started. */
  online: boolean;
  /** The size of packet that came with its address. */
  mtu?: number;
  /** The DNS servers that came with this address. */
  dns: string[];
  /** What the metadata service answered to its last start. */
  metadata_answer: 'received' | 'missed';
  /** Its public key was written on its disk. */
  key_installed: boolean;
  /** The volumes that Nova believes it plugged. */
  mappings: { id: string; volume_id: string; device: string; attachment_id: string }[];
  /** The volumes that the hypervisor gave to the VM. */
  disks: { volume_id: string; device: string; paths?: string[]; opened_at?: number }[];
  /** A disk gave it errors, and its system made it read-only until the next start. */
  disk_errors?: true;
  /** Where its own disk is, when the lab has Ceph. */
  disk?: 'local' | 'ceph';
  /** Its disk was lost with its host, and made again from the image. */
  disk_lost?: true;
  /** The learner has an account inside, and may log in. */
  open: boolean;
  actions: Action[];
}

export interface Volume {
  id: string;
  name: string;
  description: string | null;
  /** In GiB. */
  size: number;
  status: 'creating' | 'available' | 'reserved' | 'in-use' | 'detaching' | 'deleting' | 'extending' | 'error';
  metadata: Record<string, string>;
  project_id: string;
  user_id: string;
  created_at: number;
  updated_at: number;
  /** Its type, when it is not the usual one, and the backend that holds it, when there are several. */
  type?: string;
  backend?: string;
  task: VolumeTask | null;
}

/** `host`: the agent of the compute host must act. `storage`: `cinder-volume` must, before `deadline` when there is one. */
export interface VolumeTask {
  name: 'create' | 'delete' | 'attach' | 'detach' | 'extend';
  /** For `extend`, in GiB. */
  new_size?: number;
  step: 'host' | 'storage';
  next_at: number;
  deadline?: number;
  server_id?: string;
  attachment_id?: string;
  request_id?: string;
}

export interface VolumeType {
  id: string;
  name: string;
  description: string | null;
  is_public: boolean;
  extra_specs: Record<string, string>;
}

/** What Cinder knows of a volume plugged into a VM. */
export interface Attachment {
  id: string;
  volume_id: string;
  server_id: string;
  device: string;
  status: 'reserved' | 'attached';
  attached_at: number | null;
}

export interface Host {
  name: string;
  /**
   * Only a `compute` host runs VMs. `network` carries the routers and the DHCP service, `storage` carries the volumes, and
   * `control` carries the APIs, the databases, the routers and the DHCP service.
   */
  role: 'compute' | 'network' | 'storage' | 'control';
  vcpus: number;
  ram: number;
  /** The memory that Nova keeps for the host itself, as its agent told Placement. */
  reserved_ram: number;
  disk: number;
  enabled: boolean;
  disabled_reason: string | null;
  /** Nova has no record of this compute host: its service never started, or someone deleted it. */
  unknown_to_nova?: true;
  /** When someone deleted its network agent from the lists of Neutron. It comes back if it still reports. */
  agent_deleted_at?: number;
  /** The administrator says that the service is down, whatever it reports. */
  forced_down: boolean;
  /** `broken`: it is off and does not come back on. */
  power: 'on' | 'off' | 'broken';
  /** When it last came on, in simulated milliseconds. */
  booted_at: number;
  /** When it last went off. */
  off_since: number | null;
  agent: Agent;
  /** The other containers that can be restarted, by name. */
  helpers: Record<string, Helper>;
  /** The Open vSwitch agent erases the flows when it starts (`drop_flows_on_start`). */
  drops_flows: boolean;
  /** Until when the VMs of this host have no network, because their flows were erased. */
  flows_back_at: number;
  /** VMs that Nova moved away or deleted while nobody on this host could act. */
  leftovers: { id: string; name: string; reason: 'evacuated' | 'deleted' | 'migrated'; running: boolean }[];
  /** VMs that a power cut stopped. Nova does not know it until the agent is back. */
  cut_off_vms: string[];
  /** A VM was started elsewhere while it still ran here: two machines wrote to the same disk. */
  ran_twice: boolean;
  /** Its last restart found no VM on it, and Nova sent it nothing new. */
  clean_restart: boolean;
  journal: JournalLine[];
  /** Lines of the log of its agent. */
  log: LogLine[];
  /** The machine itself. Only in the labs that look at it. */
  hardware?: Hardware;
  /** It is not in the server room: it has not come yet, or it has left. */
  away?: 'not-there-yet' | 'retired';
  /** Its power was cut, or its machine died: no process had the time to say goodbye. */
  crashed?: boolean;
  /** Since when nobody hears its agents, because the queues or the database do not answer. */
  silent_since?: number;
  /** How many times its system was installed again since the start of the lab. */
  installs?: number;
  /** For the SSH of the deploy host: `changed` when it remembers the keys of the system before, `unknown` when it has none. */
  ssh_key?: 'changed' | 'unknown';
}

export interface Hardware {
  model: string;
  serial: string;
  bought_at: number;
  warranty_until: number;
  memory: { slot: string; size_gb: number; failing_since?: number }[];
  /** Its system disk gives warnings. */
  disk_failing_since?: number;
  /** It no longer starts, because of this part. */
  dead?: 'board' | 'disk';
  /** The log of its BMC, which survives a new system. */
  events: { at: number; sensor: string; text: string }[];
  /** What was changed in it since the start of the lab. */
  work: string[];
}

/** Something that happens one day, in a lab that lasts for years. */
export interface TimelineEvent {
  /** Days since the event before. */
  after_days: number;
  title: string;
  text: string;
  host?: string;
  fault?: Fault;
  /** The server is delivered on that day. */
  arrives?: boolean;
  /** When it happened. */
  at?: number;
}

/** The main agent of a host, in its container, managed by its systemd unit. */
export interface Agent {
  /** Start of the container, which may be a little in the future; `null` when it is stopped. */
  started_at: number | null;
  stopped_at: number | null;
  /** Its connection to RabbitMQ. */
  connected: boolean;
  unit_active: boolean;
  /** Last report to Nova, once it no longer reports. */
  last_report: number;
  /** True from a start until the agent has looked at what changed without it. */
  returning: boolean;
}

/** Another container of a host. A lab can stop it or restart it. */
export interface Helper {
  /** The last start, which is in the future during a restart; `null` when it is stopped. */
  started_at: number | null;
  stopped_at: number | null;
  /** During a restart, the old container runs until then. */
  stops_at: number | null;
  /** When that old container had started. */
  before: number | null;
  /** Started again at least once since the start of the lab. */
  restarted: boolean;
  /** When it will erase the flows of the VMs. */
  drops_at?: number;
  journal: JournalLine[];
}

export interface JournalLine {
  at: number;
  /** Program that wrote it, such as `systemd[1]`. */
  from: string;
  text: string;
}

export interface LogLine {
  at: number;
  level: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';
  logger: string;
  /** Between square brackets: the request, or `-`. */
  context: string;
  text: string;
}

export interface Project {
  id: string;
  name: string;
}

export interface User {
  id: string;
  name: string;
  password: string;
  project_id: string;
  admin: boolean;
}

export interface CloudState {
  release: string;
  /** The first project and the first user are the learner's. */
  projects: Project[];
  users: User[];
  /** The same for every project. */
  quota: {
    instances: number;
    cores: number;
    ram: number;
    key_pairs: number;
    networks: number;
    subnets: number;
    routers: number;
    floating_ips: number;
    security_groups: number;
    security_group_rules: number;
    ports: number;
  };
  /** Simulated time = real time + this shift. `--wait` moves it forward. */
  clock_shift: number;
  tokens: { id: string; user_id: string }[];
  images: Image[];
  flavors: Flavor[];
  networks: Network[];
  subnets: Subnet[];
  routers: Router[];
  ports: Port[];
  floating_ips: FloatingIp[];
  security_groups: SecurityGroup[];
  keypairs: Keypair[];
  servers: Server[];
  volumes: Volume[];
  attachments: Attachment[];
  /** What Placement counts, when it is not what Nova wrote. */
  allocations: Allocation[];
  /** Grows with each change made by hand in Placement. */
  placement_generation: number;
  migrations: Migration[];
  hosts: Host[];
  /** Only when the learner has the deploy host, and `kolla-ansible`. */
  deployment?: Deployment;
  /** Only with several control hosts, in a cloud in use. */
  cluster?: Cluster;
  /** The services that somebody deleted from Keystone, by their name. */
  removed_services?: string[];
  /** The network at the other end of the external cable. */
  outside?: { cidr: string; gateway: string };
  /** The other networks that reach the servers. */
  cables?: Cable[];
  /** The storage beside the cloud: a Ceph cluster, and an array. */
  ceph?: Ceph;
  array?: StorageArray;
  volume_types?: VolumeType[];
  /** What happens in the years to come, and how many of these events are past. */
  timeline?: { events: TimelineEvent[]; done: number };
  /** The servers on the shelf, that can take the place of another one. */
  spares?: Spare[];
  /** The biggest packet that the switch between the servers lets pass. 1500 when it is not said. */
  road_mtu?: number;
  /** The system and the network of the servers, by their names (`node.ts`). Only in the labs about them. */
  nodes?: Record<string, Node>;
}

/** What several control hosts hold together (`cluster.ts`). Hosts are known by their names. */
export interface Cluster {
  /** When the count of the changes of the database starts. */
  since: number;
  /** Who has the shared address. */
  address: string | null;
  /** The queues have their majority. */
  messages: boolean;
  database: {
    /** The cluster has its majority: it answers. */
    primary: boolean;
    /** Its members, or those of the last time when it had its majority. */
    view: string[];
    /** The processes that were in the cluster and still run. */
    running: string[];
    /** Who has kept the list of the others on its disk. */
    remembers: string[];
    synced_at: Record<string, number>;
    /** How far the data of each one go. None on a new disk. */
    position: Record<string, number>;
  };
  /** `copies`: the hosts that each queue counts on. `empty`: those among them whose disk is new. */
  queues: { members: string[]; copies: string[]; empty: string[] };
  routers: Record<string, { host: string | null; since: number }>;
  dhcp: Record<string, { hosts: string[]; since: number }>;
  /** What the cloud has lost at least once since the start of the lab. */
  troubles: ('api' | 'messages' | 'router')[];
}

/**
 * How the learner gets `kolla-ansible`. `none`: this lab does without it. `venv`: to install in a virtual environment.
 * `active`: it is there, and this environment is active. `system`: it is there for every user.
 */
export type KollaTools = 'none' | 'venv' | 'active' | 'system';

/** The deploy host, and what Kolla-Ansible put on the others. */
export interface Deployment {
  tools: KollaTools;
  /** The commands of `kolla-ansible` that this lab can run. */
  commands: string[];
  /** Those whose last complete run ended without a failure. */
  passed: string[];
  /** Addresses of the network of the servers that a forgotten machine has. */
  strangers: string[];
  /** The cloud works, with its VMs: the main agents live and die as in the other labs. */
  in_service: boolean;
  /** The images that have a new build in the registry, by the last part of their name. */
  new_builds: string[];
  /** The registry of the island: where its images are, their tags from the oldest to the newest, and the images that do not work. */
  registry?: { address: string; tags: string[]; broken?: string[] };
  /** The two network interfaces of each host: the first has its address, the second has none. */
  interfaces: [string, string];
  /** The texts of the files, by their MD5: many hosts have the same ones. */
  texts: Record<string, string>;
  hosts: Record<string, DeployedHost>;
  /** What its runs created besides files and containers: databases, accounts, services, settings of the kernel. */
  created: string[];
  /** The certificates that the lab knows, by the name in their file. */
  certificates?: Record<string, Certificate>;
  /** A server that will leave the network soon: how many tasks it still does. Only while the site is built. */
  leaving?: { host: string; after: number };
  /** A run ended well with an encrypted `passwords.yml`. */
  ran_locked?: boolean;
  /** For how long its containers have been running, in milliseconds. Two weeks when it says nothing. */
  age?: number;
  /** The password that the database was made with. */
  database_password?: string;
  /** The password that MariaDB has for the user of each service, since the last run that gave one. */
  database_users?: Record<string, string>;
  /** The cells of Nova, as `nova-manage cell_v2 list_cells` shows them. */
  cells: { name: string; uuid: string; transport_url: string; database: string }[];
}

/** Files are paths with the MD5 of their text. */
/** A network of the real world, on a card of each server. With `vlan`, its packets carry this number. */
export interface Cable {
  name: string;
  card: string;
  vlan?: number;
  cidr: string;
  gateway: string;
}

export interface DeployedHost {
  /** A new server: a system, and nothing of Kolla-Ansible. */
  bare: boolean;
  /** Ansible has already sent something to it. */
  reached: boolean;
  /** Docker is installed and runs. */
  docker: boolean;
  /** The packages of the system that a run looks for, adds or removes. */
  packages: string[];
  /** The service that keeps the clock right. */
  clock: 'running' | 'stopped';
  /** What Docker keeps: the images that it has, and its volumes. */
  images: string[];
  /** Those whose new build is there. */
  rebuilt: string[];
  volumes: string[];
  /** Its network interfaces, when they do not have the names of the others. */
  interfaces?: [string, string];
  /** Other cards, without an address. */
  more_cards?: string[];
  /** The bridges of Open vSwitch that Kolla-Ansible made there, with their cards. */
  bridges?: Record<string, string[]>;
  /** The disks that it has besides the one of its system. */
  disks?: Disk[];
  files: Record<string, string>;
  folders: string[];
  containers: Record<string, DeployedContainer>;
}

export interface Certificate {
  subject: string;
  issuer: string;
  from: number;
  to: number;
}

/** `pv`: LVM may use it. `group`: the volume group that is on it. */
export interface Disk {
  name: string;
  size_gb: number;
  pv?: boolean;
  group?: string;
  grouped_at?: number;
}

export interface DeployedContainer {
  /** The last part of the name of its image, and whether Docker checks its health. Only for a first deployment. */
  image?: string;
  checked?: boolean;
  /** The whole name of its image, when it is not the usual one (`usualImage`). */
  image_name?: string;
  /** It runs the new build of its image. */
  rebuilt?: boolean;
  /** Where its files are on the host, when its name does not say it. */
  folder?: string;
  /** Its image, volumes and options. When they change, Kolla-Ansible makes a new container. */
  params: string;
  /** The files that it copied at its last start, by their path inside. */
  loaded: Record<string, string>;
  /** When Docker made it, when that was after the start of the lab. */
  created_at?: number;
  /** Its last start, when that was after the start of the lab. */
  started_at: number | null;
  /** Kolla-Ansible stopped it, or someone else, or it cannot start. */
  stopped_at?: number;
  /** `cinder_volume`, `glance_api`: the storage that it could open at its last start, by the name of the backend. */
  opened?: string[];
  /** It stops at each start, and its unit starts it again: since when. */
  failing_since?: number;
  /** A server of the database that starts, and finds no cluster to join. */
  waiting?: true;
  /** What it wrote in its log since the start of the lab. Only for the database and the Open vSwitch agent. */
  log?: { at: number; text: string }[];
}
