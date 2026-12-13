import { DirpeekRelayDurableObject } from "./durableObject.js";
import type { RelayEnv } from "./types.js";
import { handleRelayRequest } from "./worker.js";

const worker: ExportedHandler<RelayEnv> = {
  fetch(request: Request, env: RelayEnv): Promise<Response> {
    return handleRelayRequest(request, env);
  },
};

export default worker;
export { DirpeekRelayDurableObject, handleRelayRequest };
export { createCloudflareRuntime, RelaySession } from "./session.js";
export type {
  RelayDurableObjectId,
  RelayDurableObjectNamespace,
  RelayDurableObjectState,
  RelayDurableObjectStub,
  RelayEnv,
  RelayRuntime,
  RelayWebSocket,
} from "./types.js";
