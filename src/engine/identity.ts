/** Keystone: sign in, tokens, the catalogue of services, the learner's own project. */
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Cloud } from './cloud.ts';

const VERSION = {
  id: 'v3.14',
  status: 'stable',
  updated: '2020-04-07T00:00:00Z',
  links: [{ rel: 'self', href: `${CLOUD_URL}/identity/v3/` }],
  'media-types': [{ base: 'application/json', type: 'application/vnd.openstack.identity-v3+json' }],
};

const DOMAIN = { id: 'default', name: 'Default' };
const TOKEN_HOURS = 24;

function catalog() {
  const service = (type: string, name: string, url: string) => ({
    type,
    name,
    id: `${name}-service`,
    endpoints: ['public', 'internal'].map((kind) => ({
      id: `${name}-${kind}`,
      interface: kind,
      region: 'RegionOne',
      region_id: 'RegionOne',
      url,
    })),
  });
  return [
    service('identity', 'keystone', `${CLOUD_URL}/identity`),
    service('image', 'glance', `${CLOUD_URL}/image`),
    service('compute', 'nova', `${CLOUD_URL}/compute/v2.1`),
    service('network', 'neutron', `${CLOUD_URL}/network`),
  ];
}

function signIn(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  const auth = req.body?.auth;
  const refused = new ApiError(401, 'unauthorized', 'The request you have made requires authentication.');
  const methods: string[] = auth?.identity?.methods ?? [];
  if (methods.includes('password')) {
    const user = auth.identity.password?.user;
    const known = user?.id === state.user.id || user?.name === state.user.name;
    if (!known || user.password !== state.user.password) throw refused;
  } else if (methods.includes('token')) {
    if (!state.tokens.includes(auth.identity.token?.id)) throw refused;
  } else {
    throw refused;
  }
  const project = auth.scope?.project;
  if (project && project.id !== state.project.id && project.name !== state.project.name) throw refused;

  const token = `lab-${crypto.randomUUID().replaceAll('-', '')}`;
  state.tokens = [...state.tokens, token].slice(-50);
  const now = cloud.now();
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, '.000000Z');
  return json(
    201,
    {
      token: {
        methods: ['password'],
        user: { id: state.user.id, name: state.user.name, domain: DOMAIN, password_expires_at: null },
        project: { id: state.project.id, name: state.project.name, domain: DOMAIN },
        is_domain: false,
        roles: [
          { id: 'role-member', name: 'member' },
          { id: 'role-reader', name: 'reader' },
        ],
        catalog: catalog(),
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

  cloud.requireToken(req);
  const project = {
    id: state.project.id,
    name: state.project.name,
    domain_id: DOMAIN.id,
    parent_id: DOMAIN.id,
    description: '',
    enabled: true,
    is_domain: false,
    options: {},
    tags: [],
    links: {},
  };
  const refuse = (action: string) =>
    new ApiError(403, 'forbidden', `You are not authorized to perform the requested action: identity:${action}.`);
  if (req.method === 'GET') {
    switch (req.path) {
      case `/v3/projects/${state.project.id}`:
        return json(200, { project });
      case '/v3/auth/projects':
      case `/v3/users/${state.user.id}/projects`:
        return json(200, { projects: [project], links: {} });
      case '/v3/auth/catalog':
        return json(200, { catalog: catalog(), links: {} });
      case '/v3/projects':
        throw refuse('list_projects');
      case '/v3/users':
        throw refuse('list_users');
    }
    if (req.path.startsWith('/v3/projects/')) throw refuse('get_project');
  }
  throw notSimulated(req);
}
