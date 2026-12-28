/** Keystone: sign in, tokens, the catalogue of services, the learner's own project. */
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Cloud } from './cloud.ts';
import { stableHex } from './ids.ts';
import { filterItems } from './lists.ts';
import { endpoints } from './services.ts';
import type { CloudState, Project, User } from './types.ts';

const VERSION = {
  id: 'v3.14',
  status: 'stable',
  updated: '2020-04-07T00:00:00Z',
  links: [{ rel: 'self', href: `${CLOUD_URL}/identity/v3/` }],
  'media-types': [{ base: 'application/json', type: 'application/vnd.openstack.identity-v3+json' }],
};

const DOMAIN = { id: 'default', name: 'Default' };
const TOKEN_HOURS = 24;

function catalog(state: CloudState) {
  const places = endpoints(state);
  const service = (type: string, name: string, url: string) => ({
    type,
    name,
    id: stableHex(`service ${name}`),
    endpoints: ['public', 'internal'].map((kind) => ({
      id: `${name}-${kind}`,
      interface: kind,
      region: 'RegionOne',
      region_id: 'RegionOne',
      url,
    })),
  });
  const all = [
    service('identity', 'keystone', `${CLOUD_URL}/identity`),
    service('image', 'glance', `${CLOUD_URL}/image`),
    service('compute', 'nova', `${CLOUD_URL}/compute/v2.1`),
    service('network', 'neutron', `${CLOUD_URL}/network`),
    service('block-storage', 'cinder', `${CLOUD_URL}/volume/v3`),
    service('placement', 'placement', `${CLOUD_URL}/placement`),
  ];
  if (!places) return all;
  const heat = [
    service('orchestration', 'heat', `${places.identity}/v1/${state.projects[0]!.id}`.replace(':5000', ':8004')),
    service('cloudformation', 'heat-cfn', `${places.identity}/v1`.replace(':5000', ':8000')),
  ];
  const known = [...all.filter(({ type }) => (type === 'block-storage' ? 'volume' : type) in places), ...heat];
  return known.filter(({ name }) => !state.removed_services?.includes(name));
}

const serviceView = ({ id, name, type }: ReturnType<typeof catalog>[number]) => ({ id, name, type, enabled: true, links: {} });

function signIn(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  const auth = req.body?.auth;
  const refused = new ApiError(401, 'unauthorized', 'The request you have made requires authentication.');
  let user: User | undefined;
  const methods: string[] = auth?.identity?.methods ?? [];
  if (methods.includes('password')) {
    const asked = auth.identity.password?.user;
    user = state.users.find((u) => u.id === asked?.id || u.name === asked?.name);
    if (user?.password !== asked?.password) throw refused;
  } else if (methods.includes('token')) {
    const token = state.tokens.find((t) => t.id === auth.identity.token?.id);
    user = state.users.find((u) => u.id === token?.user_id);
  }
  if (!user) throw refused;
  const project = cloud.projectOf(user);
  const scope = auth.scope?.project;
  if (scope && scope.id !== project.id && scope.name !== project.name) throw refused;

  const token = `lab-${crypto.randomUUID().replaceAll('-', '')}`;
  state.tokens = [...state.tokens, { id: token, user_id: user.id }].slice(-50);
  const now = cloud.now();
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, '.000000Z');
  return json(
    201,
    {
      token: {
        methods: ['password'],
        user: { id: user.id, name: user.name, domain: DOMAIN, password_expires_at: null },
        project: { id: project.id, name: project.name, domain: DOMAIN },
        is_domain: false,
        roles: [
          ...(user.admin ? [{ id: 'role-admin', name: 'admin' }] : []),
          { id: 'role-member', name: 'member' },
          { id: 'role-reader', name: 'reader' },
        ],
        catalog: catalog(state),
        audit_ids: ['lab'],
        issued_at: stamp(now),
        expires_at: stamp(now + TOKEN_HOURS * 3600 * 1000),
      },
    },
    { 'X-Subject-Token': token, Vary: 'X-Auth-Token' },
  );
}

export function identity(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  if (req.method === 'GET' && req.path === '/') return json(300, { versions: { values: [VERSION] } });
  if (req.method === 'GET' && req.path === '/v3') return json(200, { version: VERSION });
  if (req.method === 'POST' && req.path === '/v3/auth/tokens') return signIn(cloud, req);

  const caller = cloud.requireToken(req);
  const projectView = (project: Project) => ({
    id: project.id,
    name: project.name,
    domain_id: DOMAIN.id,
    parent_id: DOMAIN.id,
    description: '',
    enabled: true,
    is_domain: false,
    options: {},
    tags: [],
    links: {},
  });
  const userView = (user: User) => ({
    id: user.id,
    name: user.name,
    domain_id: DOMAIN.id,
    enabled: true,
    default_project_id: user.project_id,
    options: {},
    password_expires_at: null,
    links: {},
  });
  const adminOnly = (action: string) => {
    if (caller.admin) return;
    throw new ApiError(403, 'forbidden', `You are not authorized to perform the requested action: identity:${action}.`);
  };
  const [, , kind, id, sub] = req.path.split('/').map(decodeURIComponent);
  if (kind === 'services' && id && !sub && ['GET', 'DELETE'].includes(req.method)) {
    adminOnly(`${req.method === 'GET' ? 'get' : 'delete'}_service`);
    const found = catalog(state).find((s) => s.id === id);
    if (!found) throw new ApiError(404, 'notFound', `Could not find service: ${id}.`);
    if (req.method === 'GET') return json(200, { service: serviceView(found) });
    // The others hold the cloud: what OpenStack does without one of them is not simulated.
    if (!found.name.startsWith('heat')) throw notSimulated(req);
    (state.removed_services ??= []).push(found.name);
    return { status: 204, headers: {}, body: '' };
  }
  if (req.method !== 'GET') throw notSimulated(req);
  if (kind === 'auth' && id === 'catalog') return json(200, { catalog: catalog(state), links: {} });
  if ((kind === 'auth' && id === 'projects') || (kind === 'users' && id === caller.user.id && sub === 'projects')) {
    return json(200, { projects: [projectView(caller.project)], links: {} });
  }
  if (sub) throw notSimulated(req);
  if (kind === 'services' && !id) {
    adminOnly('list_services');
    return json(200, { services: filterItems(catalog(state).map(serviceView), req.query), links: {} });
  }
  if (kind === 'projects') {
    if (!id) {
      adminOnly('list_projects');
      return json(200, { projects: filterItems(state.projects.map(projectView), req.query), links: {} });
    }
    if (id !== caller.project.id) adminOnly('get_project');
    const found = state.projects.find((p) => p.id === id);
    if (!found) throw new ApiError(404, 'notFound', `Could not find project: ${id}.`);
    return json(200, { project: projectView(found) });
  }
  if (kind === 'users') {
    if (!id) {
      adminOnly('list_users');
      return json(200, { users: filterItems(state.users.map(userView), req.query), links: {} });
    }
    if (id !== caller.user.id) adminOnly('get_user');
    const found = state.users.find((u) => u.id === id);
    if (!found) throw new ApiError(404, 'notFound', `Could not find user: ${id}.`);
    return json(200, { user: userView(found) });
  }
  if (kind === 'domains' && id === DOMAIN.id) return json(200, { domain: { ...DOMAIN, enabled: true, links: {} } });
  throw notSimulated(req);
}
