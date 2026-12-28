/** Requests and answers of the simulated API, and the error formats of each service. */

/** Address of the cloud, as the client sees it. No request ever leaves the page. */
export const CLOUD_URL = 'http://cloud.lab';

export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: any;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** An error answer. Thrown by a route, turned into an answer by the cloud. */
export class ApiError extends Error {
  readonly status: number;
  readonly kind: string;
  constructor(status: number, kind: string, message: string) {
    super(message);
    this.status = status;
    this.kind = kind;
  }
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): ApiResponse {
  return {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === null ? '' : JSON.stringify(body),
  };
}

export type Service = 'identity' | 'image' | 'compute' | 'network' | 'volume' | 'placement';

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Request Entity Too Large',
  500: 'Internal Server Error',
  501: 'Not Implemented',
};

/** Placement puts a sentence of its web library before its own. The client only shows the last one. */
const EXPLAINED: Record<number, string> = {
  400: 'The server could not comply with the request since it is either malformed or otherwise incorrect.',
  403: 'Access was denied to this resource.',
  404: 'The resource could not be found.',
  409: 'There was a conflict when trying to complete your request.',
};

/** Each service writes its errors in its own way; the client reads them all. */
export function errorResponse(service: Service, error: ApiError): ApiResponse {
  const { status, kind, message } = error;
  switch (service) {
    case 'identity':
      return json(status, { error: { code: status, message, title: TITLES[status] ?? 'Error' } });
    case 'compute':
    case 'volume':
      return json(status, { [kind]: { code: status, message } });
    case 'placement': {
      // The client shows the title of a server error, and the end of the detail of the others.
      const detail = `${EXPLAINED[status] ?? ''}\n\n${message}`;
      return json(status, { errors: [{ status, title: status === 501 ? message : TITLES[status], detail, code: kind }] });
    }
    case 'network':
      return json(status, { NeutronError: { type: kind, message, detail: '' } });
    case 'image': {
      const title = `${status} ${TITLES[status] ?? 'Error'}`;
      return {
        status,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
        body: `<html>\n <head>\n  <title>${title}</title>\n </head>\n <body>\n  <h1>${title}</h1>\n  ${message}<br /><br />\n\n\n </body>\n</html>`,
      };
    }
  }
}

/** What the engine says when a lab reaches the edge of the simulation. It never invents an answer. */
export function notSimulated(req: ApiRequest): ApiError {
  return new ApiError(501, 'notImplemented', `This simulated cloud does not answer "${req.method} ${req.path}" yet.`);
}
