import {
  CONTENT_TYPE_JSON,
  CORS_ALLOW_METHODS_MCP,
  HEADER_CONTENT_TYPE,
  HEADER_UPGRADE,
  RELAY_DO_SINGLETON_NAME,
  RELAY_MCP_PATH_PREFIX,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_MCP,
  RELAY_ROUTE_WS,
  WEBSOCKET_UPGRADE_VALUE,
} from "@dirpeek/shared";
import { authenticateMcpRequest, authenticateWsRequest } from "./auth.js";
import {
  ALLOW_HEADER_HEALTH,
  ALLOW_HEADER_WS,
  HTTP_METHOD_GET,
  HTTP_METHOD_OPTIONS,
  HTTP_METHOD_POST,
  INTERNAL_RELAY_MCP_URL,
  PATH_SEPARATOR,
  ZERO,
} from "./constants.js";
import { parseAndValidateMcpRequest } from "./mcpPayload.js";
import {
  createCorsPreflightResponse,
  createDarkNotFoundResponse,
  createHealthResponse,
  createMethodNotAllowedResponse,
  createUnauthorizedResponse,
  createUpgradeRequiredResponse,
} from "./responses.js";
import type { RelayEnv } from "./types.js";

type McpRouteMatch =
  | { readonly matched: true; readonly pathSecret: string | null }
  | { readonly matched: false };

function matchMcpRoute(pathname: string): McpRouteMatch {
  if (pathname === RELAY_ROUTE_MCP) {
    return { matched: true, pathSecret: null };
  }
  if (pathname.startsWith(RELAY_MCP_PATH_PREFIX)) {
    const segment = pathname.slice(RELAY_MCP_PATH_PREFIX.length);
    if (segment.length === ZERO || segment.includes(PATH_SEPARATOR)) {
      return { matched: false };
    }
    return { matched: true, pathSecret: segment };
  }
  return { matched: false };
}

function getSingletonStub(env: RelayEnv) {
  const id = env.RELAY_DO.idFromName(RELAY_DO_SINGLETON_NAME);
  return env.RELAY_DO.get(id);
}

export async function handleRelayRequest(
  request: Request,
  env: RelayEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (url.pathname === RELAY_ROUTE_HEALTH) {
    if (method !== HTTP_METHOD_GET) {
      return createMethodNotAllowedResponse(ALLOW_HEADER_HEALTH, false);
    }
    return createHealthResponse();
  }

  const mcpRoute = matchMcpRoute(url.pathname);
  if (mcpRoute.matched) {
    if (method === HTTP_METHOD_OPTIONS) {
      return createCorsPreflightResponse();
    }
    if (method !== HTTP_METHOD_POST) {
      return createMethodNotAllowedResponse(CORS_ALLOW_METHODS_MCP, true);
    }

    const authenticated = await authenticateMcpRequest(
      request,
      url,
      env,
      mcpRoute.pathSecret,
    );
    if (!authenticated) {
      return createUnauthorizedResponse(true);
    }

    const validated = await parseAndValidateMcpRequest(request);
    if (!validated.ok) {
      return validated.response;
    }

    const forwardRequest = new Request(INTERNAL_RELAY_MCP_URL, {
      method: HTTP_METHOD_POST,
      headers: {
        [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      },
      body: JSON.stringify(validated.request),
    });

    return getSingletonStub(env).fetch(forwardRequest);
  }

  if (url.pathname === RELAY_ROUTE_WS) {
    if (method !== HTTP_METHOD_GET) {
      return createMethodNotAllowedResponse(ALLOW_HEADER_WS, false);
    }

    const authenticated = await authenticateWsRequest(request, url, env);
    if (!authenticated) {
      return createUnauthorizedResponse(false);
    }

    const upgradeHeader = request.headers.get(HEADER_UPGRADE);
    if (
      upgradeHeader === null ||
      upgradeHeader.toLowerCase() !== WEBSOCKET_UPGRADE_VALUE
    ) {
      return createUpgradeRequiredResponse();
    }

    return getSingletonStub(env).fetch(request);
  }

  return createDarkNotFoundResponse();
}
