/** Glance: the images a VM can start from. Read only in this prototype. */
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Cloud } from './cloud.ts';
import { filterItems } from './lists.ts';
import type { Image } from './types.ts';

const CREATED = '2026-04-01T08:00:00Z';

function view(image: Image) {
  return {
    id: image.id,
    name: image.name,
    status: 'active',
    visibility: 'public',
    protected: false,
    size: image.size,
    virtual_size: image.virtual_size,
    min_disk: image.min_disk,
    min_ram: image.min_ram,
    disk_format: image.disk_format,
    container_format: 'bare',
    ...(image.os_distro ? { os_distro: image.os_distro } : {}),
    owner: 'admin-project',
    os_hidden: false,
    tags: [],
    created_at: CREATED,
    updated_at: CREATED,
    self: `/v2/images/${image.id}`,
    file: `/v2/images/${image.id}/file`,
    schema: '/v2/schemas/image',
  };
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
  cloud.requireToken(req);
  if (req.method === 'GET' && req.path === '/v2/images') {
    // Glance also accepts several values at once: `id=in:one,two`.
    const query = new URLSearchParams();
    for (const [name, value] of req.query) {
      const values = value.startsWith('in:') ? value.slice(3).split(',') : [value];
      for (const one of values) query.append(name, one);
    }
    const images = filterItems(cloud.state.images.map(view), query);
    return json(200, { images, schema: '/v2/schemas/images', first: '/v2/images' });
  }
  const id = /^\/v2\/images\/([^/]+)$/.exec(req.path)?.[1];
  if (id) {
    const found = cloud.state.images.find((i) => i.id === decodeURIComponent(id));
    if (!found) throw new ApiError(404, 'notFound', `No image found with ID ${decodeURIComponent(id)}`);
    if (req.method === 'GET') return json(200, view(found));
    if (req.method === 'DELETE' || req.method === 'PATCH') {
      throw new ApiError(403, 'forbidden', 'You are not authorized to complete this action.');
    }
  }
  throw notSimulated(req);
}
