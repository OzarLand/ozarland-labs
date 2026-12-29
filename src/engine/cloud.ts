/**
 * The fictional cloud: it answers the OpenStack HTTP API from a state kept in memory.
 *
 * The rules and messages are read in the code of the release it plays (2026.1: Nova 33.0.2, Neutron 28.0.2,
 * Glance 32.0.0, Keystone 29.0.2, Cinder 28.3.0,
 * Placement 15.0.0). What it does not know, it refuses with an error 501.
 */
import { ApiError, CLOUD_URL, errorResponse } from './http.ts';
import type { ApiRequest, ApiResponse, Service } from './http.ts';
import { identity } from './identity.ts';
import { settleHosts } from './hosts.ts';
import { settleArray } from './backends.ts';
import { settleCeph } from './ceph.ts';
import { settleNodes } from './node.ts';
import { settleCluster } from './cluster.ts';
import { settleSwitches } from './switches.ts';
import { settleDhcp } from './dhcp.ts';
import { image } from './image.ts';
import { compute, settleServers } from './compute.ts';
import { network } from './network.ts';
import { placement } from './placement-api.ts';
import { databaseAnswers } from './database.ts';
import { endpoints, glanceEnters, isServed } from './services.ts';
import { settleVolumes, volume } from './volumes.ts';
import type { CloudState, Project, User } from './types.ts';

/** Who sends the request. */
export interface Caller {
  user: User;
  project: Project;
  admin: boolean;
}

const SERVICES: Record<Service, (cloud: Cloud, req: ApiRequest) => ApiResponse> = {
  identity,
  image,
  compute,
  network,
  volume,
  placement,
};

export class Cloud {
  state: CloudState;
  private readonly realNow: () => number;

  constructor(state: CloudState, realNow: () => number = Date.now) {
    this.state = state;
    this.realNow = realNow;
  }

  /** Simulated time, in milliseconds. */
  now(): number {
    return this.realNow() + this.state.clock_shift;
  }

  /** Moves the simulated clock forward: this is what waiting means in the lab. */
  advance(seconds: number): void {
    this.state.clock_shift += Math.max(0, seconds) * 1000;
    this.settle();
  }

  /** Applies everything that should have happened by now. */
  settle(): void {
    settleCeph(this);
    settleArray(this.state, this.now());
    settleCluster(this);
    settleHosts(this);
    settleNodes(this);
    settleSwitches(this);
    settleDhcp(this);
    settleServers(this);
    settleVolumes(this);
    settleDhcp(this);
  }

  /** Answers one request of the client. */
  handle(method: string, url: string, headers: Record<string, string>, body: string | null): ApiResponse {
    this.settle();
    const places = endpoints(this.state);
    if (places) return this.handleAt(places, method, url, headers, body);
    return this.answer(method, new URL(url), headers, body);
  }

  /** A cloud that Kolla-Ansible deployed: each service has its own port, behind one address. */
  private handleAt(places: Partial<Record<Service, string>>, method: string, url: string, headers: Record<string, string>, body: string | null): ApiResponse {
    const { origin, protocol, hostname, port, pathname, search } = new URL(url);
    const service = Object.entries(places).find(([, place]) => place === origin)?.[0];
    if (!service || !isServed(this.state, service as Service)) {
      const secure = protocol === 'https:';
      const text = `HTTP${secure ? 'S' : ''}ConnectionPool(host='${hostname}', port=${port || (secure ? 443 : 80)}): Max retries exceeded with url: ${pathname} (Caused by NewConnectionError('Failed to establish a new connection: ${this.state.cluster?.address === null ? '[Errno 113] No route to host' : '[Errno 111] Connection refused'}'))`;
      return { status: 0, headers: {}, body: text };
    }
    // Keystone says its versions without the database, and nothing else. The client never gets further.
    if (!databaseAnswers(this.state) && !(service === 'identity' && method === 'GET' && /^\/(v3\/?)?$/.test(pathname))) {
      const known = service === 'identity';
      return errorResponse(service as Service, known ? new ApiError(500, 'Internal Server Error', 'An unexpected error prevented the server from fulfilling your request.') : new ApiError(501, 'notImplemented', 'What this service says without its database is not simulated.'));
    }
    // The health check of Glance asks it nothing about the images.
    if (service === 'image' && (this.isBroken('glance_api') || !glanceEnters(this.state)) && !/^\/(versions)?$/.test(pathname)) {
      return errorResponse('image', new ApiError(500, 'Internal Server Error', 'The server has either erred or is incapable of performing the requested operation.'));
    }
    const answer = this.answer(method, new URL(`${CLOUD_URL}/${service}${pathname}${search}`), headers, body);
    // The services write their links with the address of the other labs.
    const moved = Object.entries(places).reduce((text, [name, place]) => text.replaceAll(`${CLOUD_URL}/${name}`, place!), answer.body);
    return { ...answer, body: moved };
  }

  /** Its image is one of those that do not work. */
  private isBroken(container: string): boolean {
    const { registry, hosts = {} } = this.state.deployment ?? {};
    return Object.values(hosts).some(({ containers: c }) => registry?.broken?.includes(c[container]?.image_name ?? ''));
  }

  private answer(method: string, { pathname, searchParams }: URL, headers: Record<string, string>, body: string | null): ApiResponse {
    const [, name = '', ...rest] = pathname.split('/');
    const service = name as Service;
    if (!Object.hasOwn(SERVICES, service)) {
      return errorResponse('compute', new ApiError(404, 'itemNotFound', 'The resource could not be found.'));
    }
    const lowered = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const req: ApiRequest = {
      method,
      path: `/${rest.join('/')}`.replace(/(.)\/$/, '$1'),
      query: searchParams,
      headers: lowered,
      // The file of an image is not JSON.
      body: !body || lowered['content-type'] === 'application/octet-stream' ? body : JSON.parse(body),
    };
    try {
      return SERVICES[service](this, req);
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(service, error);
      throw error;
    }
  }

  /** Every service but the sign-in page asks for a token. */
  requireToken(req: ApiRequest): Caller {
    const token = this.state.tokens.find((t) => t.id === req.headers['x-auth-token']);
    const user = token && this.state.users.find((u) => u.id === token.user_id);
    if (!user) throw new ApiError(401, 'unauthorized', 'The request you have made requires authentication.');
    return { user, project: this.projectOf(user), admin: user.admin };
  }

  projectOf(user: User): Project {
    return this.state.projects.find((p) => p.id === user.project_id)!;
  }
}
