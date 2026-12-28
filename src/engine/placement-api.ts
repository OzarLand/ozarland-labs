/**
 * The API of Placement, which `osc-placement` asks. Rules and messages: Placement 15.0.0.
 *
 * Its records are read only, except the allocations: an operator repairs those by hand. A host only has the traits that
 * Nova gives to every libvirt host; those of its processor are not known here.
 */
import type { Caller, Cloud } from './cloud.ts';
import { ApiError, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import { stableId } from './ids.ts';
import { allocate, allocations, computes, inventoryOf, lacks, usageOf } from './placement.ts';
import type { CloudState, Host, Resources } from './types.ts';

const VERSIONS = { min_version: '1.0', max_version: '1.39' };
/** `CAPABILITY_TRAITS_MAP`, for what the libvirt driver of Nova always supports. */
const TRAITS = [
  'COMPUTE_ACCELERATORS',
  'COMPUTE_DEVICE_TAGGING',
  'COMPUTE_IMAGE_TYPE_AKI',
  'COMPUTE_IMAGE_TYPE_AMI',
  'COMPUTE_IMAGE_TYPE_ARI',
  'COMPUTE_IMAGE_TYPE_ISO',
  'COMPUTE_IMAGE_TYPE_QCOW2',
  'COMPUTE_IMAGE_TYPE_RAW',
  'COMPUTE_NET_ATTACH_INTERFACE',
  'COMPUTE_NET_ATTACH_INTERFACE_WITH_TAG',
  'COMPUTE_RESCUE_BFV',
  'COMPUTE_SOCKET_PCI_NUMA_AFFINITY',
  'COMPUTE_TRUSTED_CERTS',
  'COMPUTE_VOLUME_ATTACH_WITH_TAG',
  'COMPUTE_VOLUME_EXTEND',
  'COMPUTE_VOLUME_MULTI_ATTACH',
];
const DISABLED = 'COMPUTE_STATUS_DISABLED';
const CLASSES = ['VCPU', 'MEMORY_MB', 'DISK_GB'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const refuse = (status: number, message: string) => new ApiError(status, 'placement.undefined_code', message);
const conflict = (message: string) => new ApiError(409, 'placement.concurrent_update', message);
const unknown = (message: string) => new ApiError(501, 'notImplemented', message);

/** Nova names the resource provider after the host. Its identifier is the one of the hypervisor. */
export const providerId = (host: Host) => stableId(`hypervisor ${host.name}`);
const traitsOf = (host: Host) => (host.enabled ? TRAITS : [...TRAITS, DISABLED].sort());

function versionOf(req: ApiRequest): number {
  const asked = /^placement (\S+)$/.exec(req.headers['openstack-api-version'] ?? '')?.[1] ?? '1.0';
  const minor = asked === 'latest' ? 39 : Number(/^1\.(\d+)$/.exec(asked)?.[1] ?? Number.NaN);
  if (!(minor <= 39)) throw unknown(`This simulated cloud answers Placement from ${VERSIONS.min_version} to ${VERSIONS.max_version}.`);
  return minor;
}

export function placement(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  const version = versionOf(req);
  if (req.method === 'GET' && req.path === '/') {
    return json(200, { versions: [{ id: 'v1.0', ...VERSIONS, status: 'CURRENT', links: [{ rel: 'self', href: '' }] }] });
  }
  const caller = cloud.requireToken(req);
  const [, kind = '', id, sub, item, ...rest] = req.path.split('/').map(decodeURIComponent);
  if (rest.length) throw notSimulated(req);
  const allow = (action: string) => {
    if (!caller.admin) throw refuse(403, `Policy does not allow placement:${action} to be performed.`);
  };
  if (kind === 'allocations' && id && !sub) return consumer(state, req, allow, id, version);
  if (req.method !== 'GET') throw notSimulated(req);
  switch (kind) {
    case 'resource_providers':
      return providers(state, req, allow, version, id, sub, item);
    case 'allocation_candidates':
      if (id || version < 10) throw notSimulated(req);
      allow('allocation_candidates:list');
      return candidates(state, req, version);
    case 'usages':
      if (id || version < 9) throw notSimulated(req);
      return projectUsage(state, req, caller, version);
    default:
      throw notSimulated(req);
  }
}

// ---------------------------------------------------------------- the hosts

/** Changes each time something is written about a host. Its value is invented. */
const generationOf = (state: CloudState) => 40 + state.migrations.length + state.placement_generation;

function serialize(state: CloudState, host: Host, version: number) {
  const uuid = providerId(host);
  const rels = ['', 'inventories', 'usages', ...(version >= 1 ? ['aggregates'] : []), ...(version >= 6 ? ['traits'] : []), ...(version >= 11 ? ['allocations'] : [])];
  const url = `/placement/resource_providers/${uuid}`;
  return {
    uuid,
    name: host.name,
    generation: generationOf(state),
    links: rels.map((rel) => (rel ? { rel, href: `${url}/${rel}` } : { rel: 'self', href: url })),
    ...(version >= 14 ? { parent_provider_uuid: null, root_provider_uuid: uuid } : {}),
  };
}

/** A ratio is a decimal number, even when it is round: `4.0`. */
const ratios = (answer: ApiResponse) => ({ ...answer, body: answer.body.replace(/("allocation_ratio":\d+)(?=[,}])/g, '$1.0') });

/** `VCPU:1,MEMORY_MB:2048` */
function resourcesAsked(text: string): Resources {
  const wanted: Record<string, number> = {};
  for (const part of text.split(',')) {
    const [name = '', amount = ''] = part.split(':');
    if (!/^[1-9]\d*$/.test(amount)) throw unknown(`This simulated cloud does not understand the resources "${text}".`);
    if (!CLASSES.includes(name)) throw unknown(`This simulated cloud only counts ${CLASSES.join(', ')}.`);
    wanted[name] = Number(amount);
  }
  return wanted as unknown as Resources;
}

/** `TRAIT` must be there, `!TRAIT` must not. */
function suits(host: Host, required: string | null): boolean {
  return (required ?? '').split(',').every((asked) => {
    const name = asked.replace('!', '');
    if (name && name !== DISABLED && !TRAITS.includes(name)) throw unknown(`This simulated cloud does not know whether its hosts have the trait ${name}.`);
    return !name || traitsOf(host).includes(name) !== asked.startsWith('!');
  });
}

function onlyKnows(query: URLSearchParams, names: string[]): void {
  for (const name of query.keys()) {
    if (!names.includes(name)) throw unknown(`This simulated cloud does not filter by "${name}" in Placement yet.`);
  }
}

function providers(state: CloudState, req: ApiRequest, allow: (action: string) => void, version: number, id?: string, sub?: string, item?: string): ApiResponse {
  const all = computes(state);
  if (!id) {
    allow('resource_providers:list');
    onlyKnows(req.query, ['name', 'uuid', 'in_tree', 'resources', 'required']);
    const wanted = req.query.get('resources');
    const resources = wanted ? resourcesAsked(wanted) : null;
    const is = (name: string, value: (h: Host) => string) => (h: Host) => !req.query.get(name) || req.query.get(name) === value(h);
    const found = all
      .filter(is('name', (h) => h.name))
      .filter(is('uuid', providerId))
      .filter(is('in_tree', providerId))
      .filter((h) => suits(h, req.query.get('required')) && (!resources || !lacks(state, h, resources)));
    return json(200, { resource_providers: found.map((h) => serialize(state, h, version)) });
  }
  const host = all.find((h) => providerId(h) === id);
  const actions: Record<string, string> = { '': 'show', inventories: `inventories:${item ? 'show' : 'list'}`, usages: 'usages', traits: 'traits:list', allocations: 'allocations:list', aggregates: 'aggregates:list' };
  const action = actions[sub ?? ''];
  if (!action || (item && sub !== 'inventories')) throw notSimulated(req);
  allow(`resource_providers:${action}`);
  const none = `No resource provider with uuid ${id} found`;
  const wrapped: Record<string, string> = {
    inventories: `${none} : ${none}`,
    usages: `${none}: ${none}`,
    allocations: `Resource provider '${id}' not found: ${none}`,
  };
  if (!host) throw refuse(404, wrapped[sub ?? ''] ?? none);
  const resource_provider_generation = generationOf(state);
  switch (sub) {
    case undefined:
      return json(200, serialize(state, host, version));
    case 'inventories': {
      const inventories = Object.fromEntries(
        Object.entries(inventoryOf(host)).map(([name, i]) => [name, { ...i, min_unit: 1, max_unit: i.total, step_size: 1 }]),
      );
      if (!item) return ratios(json(200, { resource_provider_generation, inventories }));
      if (!inventories[item]) throw refuse(404, `No inventory of class ${item} for ${id}`);
      return ratios(json(200, { ...inventories[item], resource_provider_generation }));
    }
    case 'usages':
      return json(200, { resource_provider_generation, usages: usageOf(state, host) });
    case 'traits':
      if (version < 6) throw notSimulated(req);
      return json(200, { resource_provider_generation, traits: traitsOf(host) });
    case 'aggregates':
      if (version < 1) throw notSimulated(req);
      return json(200, { aggregates: [], ...(version >= 19 ? { resource_provider_generation } : {}) });
    default: {
      const held = [...allocations(state)].flatMap(([consumer, on]) => {
        const resources = on[host.name];
        return resources ? [[consumer, { resources, ...(version >= 28 ? { consumer_generation: consumerGeneration(state, consumer) } : {}) }]] : [];
      });
      return json(200, { resource_provider_generation, allocations: Object.fromEntries(held) });
    }
  }
}

// ---------------------------------------------------------------- what a VM holds

const consumerGeneration = (state: CloudState, id: string) => 1 + (state.allocations.some((a) => a.consumer === id) ? state.placement_generation : 0);

function consumer(state: CloudState, req: ApiRequest, allow: (action: string) => void, id: string, version: number): ApiResponse {
  const held = allocations(state).get(id);
  const named = (name: string) => state.hosts.find((h) => h.name === name)!;
  switch (req.method) {
    case 'GET': {
      allow('allocations:list');
      const on = Object.entries(held ?? {}).map(([name, resources]) => [providerId(named(name)), { generation: generationOf(state), resources }]);
      const owner = {
        project_id: state.projects[0]!.id,
        user_id: state.users[0]!.id,
        ...(version >= 28 ? { consumer_generation: consumerGeneration(state, id) } : {}),
        ...(version >= 38 ? { consumer_type: state.migrations.some((m) => m.uuid === id) ? 'MIGRATION' : 'INSTANCE' } : {}),
      };
      return json(200, { allocations: Object.fromEntries(on), ...(held && version >= 12 ? owner : {}) });
    }
    case 'DELETE':
      allow('allocations:delete');
      if (!held) throw refuse(404, `No allocations for consumer '${id}'`);
      allocate(state, id, {});
      return json(204, null);
    case 'PUT': {
      allow('allocations:update');
      if (!UUID.test(id)) throw refuse(400, `Malformed consumer_uuid: ${id}`);
      if (version < 12) throw unknown('This simulated cloud changes allocations from the version 1.12 of Placement.');
      if (version >= 28) {
        const got = req.body?.consumer_generation ?? null;
        const expected = held ? consumerGeneration(state, id) : null;
        if (got !== expected) throw conflict(`consumer generation conflict - expected ${expected ?? 'null'} but got ${got ?? 'None'}`);
      }
      const wanted: Record<string, Resources> = {};
      for (const [uuid, { resources }] of Object.entries<{ resources: Resources }>(req.body?.allocations ?? {})) {
        const host = computes(state).find((h) => providerId(h) === uuid);
        if (!host) throw refuse(400, `Allocation for resource provider '${uuid}' that does not exist.`);
        if (Object.keys(resources).some((name) => !CLASSES.includes(name))) throw unknown(`This simulated cloud only counts ${CLASSES.join(', ')}.`);
        // A host that is too full may keep what it has, or lose some of it.
        const more = Object.entries(resources).filter(([name, n]) => n > (held?.[host.name]?.[name as keyof Resources] ?? 0));
        const missing = more.length ? lacks(state, host, Object.fromEntries(more) as unknown as Resources, id) : undefined;
        if (missing) {
          const total = inventoryOf(host)[missing as keyof ReturnType<typeof inventoryOf>].total;
          const reason = resources[missing as keyof Resources]! > total ? 'violate inventory constraints' : 'exceed the capacity';
          throw refuse(409, `Unable to allocate inventory: Unable to create allocation for '${missing}' on resource provider '${uuid}'. The requested amount would ${reason}.`);
        }
        wanted[host.name] = resources;
      }
      allocate(state, id, wanted);
      return json(204, null);
    }
    default:
      throw notSimulated(req);
  }
}

// ---------------------------------------------------------------- where there is room

function candidates(state: CloudState, req: ApiRequest, version: number): ApiResponse {
  onlyKnows(req.query, ['resources', 'required', 'limit']);
  const resources = resourcesAsked(req.query.get('resources') ?? '');
  const found = computes(state)
    .filter((h) => suits(h, req.query.get('required')) && !lacks(state, h, resources))
    .slice(0, Number(req.query.get('limit') ?? Infinity));
  const summary = (host: Host) => {
    const used = usageOf(state, host);
    const shown = Object.entries(inventoryOf(host)).filter(([name]) => version >= 27 || name in resources);
    return {
      resources: Object.fromEntries(
        shown.map(([name, i]) => [name, { capacity: (i.total - i.reserved) * i.allocation_ratio, used: used[name as keyof Resources] }]),
      ),
      ...(version >= 17 ? { traits: traitsOf(host) } : {}),
      ...(version >= 29 ? { parent_provider_uuid: null, root_provider_uuid: providerId(host) } : {}),
    };
  };
  return json(200, {
    allocation_requests: found.map((h) => {
      const uuid = providerId(h);
      if (version < 12) return { allocations: [{ resource_provider: { uuid }, resources }] };
      return { allocations: { [uuid]: { resources } }, ...(version >= 34 ? { mappings: { '': [uuid] } } : {}) };
    }),
    provider_summaries: Object.fromEntries(found.map((h) => [providerId(h), summary(h)])),
  });
}

function projectUsage(state: CloudState, req: ApiRequest, caller: Caller, version: number): ApiResponse {
  onlyKnows(req.query, ['project_id']);
  const project = req.query.get('project_id');
  if (!caller.admin && project !== caller.project.id) throw refuse(403, 'Policy does not allow placement:usages to be performed.');
  if (version >= 38) throw unknown('This simulated cloud gives the usage of a project up to the version 1.37 of Placement.');
  const usages: Record<string, number> = {};
  // Every VM of this cloud belongs to the first project.
  for (const held of project === state.projects[0]!.id ? allocations(state).values() : []) {
    for (const resources of Object.values(held)) {
      for (const [name, amount] of Object.entries(resources)) usages[name] = (usages[name] ?? 0) + amount;
    }
  }
  return json(200, { usages });
}
