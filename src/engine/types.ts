/** The state of a fictional cloud. Plain data: it can be copied, saved and restored as JSON. */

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

export type VmState = 'building' | 'active' | 'stopped' | 'error';

/** Work in progress on a VM: at `next_at` (simulated milliseconds) its step takes effect. */
export interface Task {
  name: 'create' | 'delete' | 'start' | 'stop' | 'reboot';
  step: 'schedule' | 'plug' | 'finish';
  started_at: number;
  next_at: number;
}

/** One line of `openstack server event list`. */
export interface Action {
  request_id: string;
  action: string;
  start_time: number;
  updated_at: number;
  message: string | null;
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
  actions: Action[];
}

export interface Host {
  name: string;
  vcpus: number;
  ram: number;
  disk: number;
  enabled: boolean;
  disabled_reason: string | null;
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
  hosts: Host[];
}
