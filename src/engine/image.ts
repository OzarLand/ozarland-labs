/** Glance: the images a VM can start from. The learner adds one only in a cloud that they deploy. */
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Caller, Cloud } from './cloud.ts';
import { addRbd, glanceRefusal, glanceStores, poolStops, removeRbd } from './ceph.ts';
import { isDeployed } from './deployed.ts';
import { filterItems } from './lists.ts';
import type { CloudState, Image } from './types.ts';

const CREATED = '2026-04-01T08:00:00Z';

/** The only file of an image that the page knows. It holds this line, and the simulation knows the rest. */
export const CIRROS = {
  address: /^https:\/\/github\.com\/cirros-dev\/cirros\/releases\/download\/0\.6\.3\/+cirros-0\.6\.3-x86_64-disk\.img$/,
  text: 'A stand-in for cirros-0.6.3-x86_64-disk.img: nothing was downloaded.\n',
  // Read in the real file.
  size: 21_692_416,
  virtual_size: 117_440_512,
  /** What `qemu-img convert -O raw` makes of it. */
  raw: 'A stand-in for cirros-0.6.3-x86_64-disk.img, as a raw disk of 112 MiB.\n',
};

function view(image: Image, state: CloudState) {
  const made = image.created_at ?? CREATED;
  const queued = image.status === 'queued';
  return {
    ...image.properties,
    id: image.id,
    name: image.name,
    status: image.status ?? 'active',
    visibility: image.visibility ?? 'public',
    protected: false,
    size: queued ? null : image.size,
    virtual_size: queued ? null : image.virtual_size,
    min_disk: image.min_disk,
    min_ram: image.min_ram,
    disk_format: image.disk_format,
    container_format: 'bare',
    ...(image.os_distro ? { os_distro: image.os_distro } : {}),
    ...(state.ceph && !queued ? { stores: image.store ?? 'file', ...(glanceStores(state).shows_url ? { direct_url: address(state, image) } : {}) } : {}),
    owner: image.owner ?? 'admin-project',
    os_hidden: false,
    tags: [],
    created_at: made,
    updated_at: made,
    self: `/v2/images/${image.id}`,
    file: `/v2/images/${image.id}/file`,
    schema: '/v2/schemas/image',
  };
}

/** Where the file is: Nova reads it there when Glance shows it. */
const address = (state: CloudState, image: Image) => (image.store === 'rbd' ? `rbd://${state.ceph!.fsid}/images/${image.id}/snap` : `file:///var/lib/glance/images/${image.id}`);

function create(cloud: Cloud, caller: Caller, req: ApiRequest): ApiResponse {
  const { name, visibility = 'shared', disk_format, container_format, min_disk = 0, min_ram = 0, ...properties } = req.body;
  if (!['qcow2', 'raw'].includes(disk_format) || container_format !== 'bare') throw new ApiError(501, 'notImplemented', 'This simulated cloud only knows the disk formats qcow2 and raw, in the container format bare.');
  if (Object.values(properties).some((v) => typeof v !== 'string')) throw notSimulated(req);
  const image: Image = {
    id: crypto.randomUUID(),
    name: name ?? '',
    size: 0,
    virtual_size: 0,
    min_disk,
    min_ram,
    disk_format,
    status: 'queued',
    visibility,
    owner: caller.project.id,
    created_at: new Date(cloud.now()).toISOString().replace(/\.\d+Z$/, 'Z'),
    properties,
  };
  cloud.state.images.push(image);
  return json(201, view(image, cloud.state));
}

/** The file comes after the image. */
function upload({ state, now }: { state: CloudState; now: number }, image: Image, content: unknown): ApiResponse {
  const format = content === CIRROS.text ? 'qcow2' : content === CIRROS.raw ? 'raw' : undefined;
  if (!format) throw new ApiError(501, 'notImplemented', 'This simulated cloud only knows the image of CirrOS 0.6.3 that "curl" brings here, and the raw disk that "qemu-img" makes of it.');
  if (format !== image.disk_format) throw new ApiError(501, 'notImplemented', `This file is a ${format} disk, and the image says ${image.disk_format}. What becomes of it is not simulated: give the right --disk-format.`);
  const virtual_size = CIRROS.virtual_size;
  const size = format === 'raw' ? virtual_size : CIRROS.size;
  if (state.ceph) {
    image.store = glanceStores(state).default as 'file' | 'rbd';
    if (image.store === 'rbd') store(state, image, size, now);
  }
  Object.assign(image, { size, virtual_size, status: 'active', system: 'cirros', login: "login as 'cirros' user. default password: 'gocubsgo'. use 'sudo' for root." });
  return json(204, null);
}

/** Glance writes the file in its pool, then makes a snapshot of it, which nobody can delete by mistake. */
function store(state: CloudState, image: Image, size: number, now: number): void {
  const container = Object.values(state.deployment!.hosts).find((h) => 'glance_api' in h.containers)!.containers.glance_api!;
  const log = (container.log ??= []);
  if (!container.opened?.includes('rbd')) throw new ApiError(410, 'gone', 'Error in store configuration. Adding images to store is disabled.');
  const why = glanceRefusal(state, now);
  if (why) {
    log.push({ at: now, text: `ERROR glance.api.v2.image_data Failed to upload image data due to internal error: ${why}` });
    throw new ApiError(500, 'Internal Server Error', 'The server has either erred or is incapable of performing the requested operation.');
  }
  if (poolStops(state.ceph!, 'images', now)) throw new ApiError(501, 'notImplemented', 'Ceph takes no more data for now, and Glance would wait for it. This is not simulated. Ask Ceph what stops it: ceph -s');
  addRbd(state, { pool: 'images', name: image.id, size, used: size, snap: 'snap', created_at: now });
}

export function image(cloud: Cloud, req: ApiRequest): ApiResponse {
  if (req.method === 'GET' && (req.path === '/' || req.path === '/versions')) {
    const versions = [17, 16, 15, 13, 12, 11, 10, 9, 7, 6, 5, 4, 3, 2, 1, 0].map((minor) => ({
      id: `v2.${minor}`,
      status: minor === 17 ? 'CURRENT' : 'SUPPORTED',
      links: [{ rel: 'self', href: `${CLOUD_URL}/image/v2/` }],
    }));
    return json(300, { versions });
  }
  const caller = cloud.requireToken(req);
  const { state } = cloud;
  const mayAdd = caller.admin && isDeployed(state);
  if (req.method === 'GET' && req.path === '/v2/images') {
    // Glance also accepts several values at once: `id=in:one,two`.
    const query = new URLSearchParams();
    for (const [name, value] of req.query) {
      const values = value.startsWith('in:') ? value.slice(3).split(',') : [value];
      for (const one of values) query.append(name, one);
    }
    const images = filterItems(state.images.map((i) => view(i, state)), query);
    return json(200, { images, schema: '/v2/schemas/images', first: '/v2/images' });
  }
  if (req.method === 'POST' && req.path === '/v2/images' && mayAdd) return create(cloud, caller, req);
  const [, id, file] = /^\/v2\/images\/([^/]+)(\/file)?$/.exec(req.path) ?? [];
  if (id) {
    const found = state.images.find((i) => i.id === decodeURIComponent(id));
    if (!found) throw new ApiError(404, 'notFound', `No image found with ID ${decodeURIComponent(id)}`);
    if (file) {
      if (req.method === 'PUT' && mayAdd) return upload({ state, now: cloud.now() }, found, req.body);
      throw notSimulated(req);
    }
    if (req.method === 'GET') return json(200, view(found, state));
    if (req.method === 'DELETE' && mayAdd) {
      if (state.servers.some((s) => s.image_id === found.id)) throw notSimulated(req);
      if (found.store === 'rbd') removeRbd(state, 'images', found.id);
      state.images = state.images.filter((i) => i !== found);
      return json(204, null);
    }
    if (req.method === 'DELETE' || req.method === 'PATCH') {
      if (mayAdd) throw notSimulated(req);
      throw new ApiError(403, 'forbidden', 'You are not authorized to complete this action.');
    }
  }
  throw notSimulated(req);
}
