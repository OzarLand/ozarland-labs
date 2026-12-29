/** The types of volumes: a name for the users, and what Cinder must look for in a backend (Cinder 28.3.0). Only where the cloud has more than one storage. */
import { hasStorage } from './backends.ts';
import type { Caller, Cloud } from './cloud.ts';
import { ApiError, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import { newId } from './ids.ts';
import type { CloudState, VolumeType } from './types.ts';

export const DEFAULT_TYPE: VolumeType = { id: '6b1f3a52-0000-4000-8000-000000000001', name: '__DEFAULT__', description: 'Default Volume Type', is_public: true, extra_specs: {} };

const all = (state: CloudState) => [...(state.volume_types ?? []), DEFAULT_TYPE];
export const typeOf = (state: CloudState, given: string) => all(state).find((t) => t.id === given || t.name === given);
export const typeView = ({ id, name, description, is_public, extra_specs }: VolumeType, specs = true) => ({
  id, name, description, is_public, ...(specs ? { extra_specs } : {}), qos_specs_id: null, 'os-volume-type-access:is_public': is_public,
});

export function volumeTypes({ state }: Cloud, caller: Caller, req: ApiRequest, id: string | undefined, sub: string | undefined, key: string | undefined): ApiResponse | undefined {
  if (!hasStorage(state)) return undefined;
  const refuse = (rule: string) => new ApiError(403, 'forbidden', `Policy doesn't allow ${rule} to be performed.`);
  const text = (values: unknown) => Object.fromEntries(Object.entries((values ?? {}) as object).map(([k, v]) => [k, String(v)]));
  if (!id && req.method === 'GET') return json(200, { volume_types: all(state).filter((t) => t.is_public || caller.admin).map((t) => typeView(t, caller.admin)) });
  if (!id && req.method === 'POST') {
    if (!caller.admin) throw refuse('volume_extension:type_create');
    const { name, description = null, extra_specs, 'os-volume-type-access:is_public': is_public = true } = req.body?.volume_type ?? {};
    if (typeOf(state, name)) throw new ApiError(409, 'conflictingRequest', `Volume Type ${name} already exists.`);
    const made: VolumeType = { id: newId(), name, description, is_public, extra_specs: text(extra_specs) };
    (state.volume_types ??= []).push(made);
    return json(200, { volume_type: typeView(made) });
  }
  const type = id === 'default' ? DEFAULT_TYPE : typeOf(state, id ?? '');
  if (!type) throw new ApiError(404, 'itemNotFound', `Volume type ${id} could not be found.`);
  if (req.method === 'GET' && !sub) return json(200, { volume_type: typeView(type, caller.admin) });
  if (!caller.admin) throw refuse('volume_extension:types_extra_specs:create');
  if (sub === 'extra_specs') {
    if (req.method === 'GET' && !key) return json(200, { extra_specs: type.extra_specs });
    if (type === DEFAULT_TYPE) throw notSimulated(req);
    if (req.method === 'POST') {
      Object.assign(type.extra_specs, text(req.body?.extra_specs));
      return json(200, { extra_specs: type.extra_specs });
    }
    if (req.method === 'DELETE' && key) {
      delete type.extra_specs[key];
      return json(202, null);
    }
  }
  if (!sub && req.method === 'DELETE' && type !== DEFAULT_TYPE) {
    if (state.volumes.some((v) => v.type === type.name)) throw new ApiError(400, 'badRequest', 'Target volume type is still in use.');
    state.volume_types = state.volume_types!.filter((t) => t !== type);
    return json(202, null);
  }
  if (!sub && req.method === 'PUT' && type !== DEFAULT_TYPE) {
    const { name = type.name, description = type.description } = req.body?.volume_type ?? {};
    for (const v of state.volumes) if (v.type === type.name) v.type = name;
    Object.assign(type, { name, description });
    return json(200, { volume_type: typeView(type) });
  }
  throw notSimulated(req);
}
