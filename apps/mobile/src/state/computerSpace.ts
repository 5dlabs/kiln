import { environmentEndpointUrl } from "@t3tools/client-runtime/environment";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import {
  COMPUTER_SPACE_MEDIA_PATH,
  COMPUTER_SPACE_STATUS_PATH,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";
import { environmentSession, usePreparedConnection } from "./session";

const COMPUTER_SPACE_HTTP_BASE_PATH = "/api/computer-space";

export interface ComputerSpaceMobileAccess {
  readonly httpBase: string;
  readonly statusUrl: string;
  readonly mediaWsUrl: string;
  readonly query: Readonly<Record<string, string>>;
  readonly credentials: boolean;
}

// Tickets are single use per media socket, so each viewer instance resolves its own access.
const computerSpaceAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((_viewer: string) =>
    connectionAtomRuntime
      .atom((get) => {
        const prepared = Option.getOrNull(
          get(environmentSession.preparedConnectionValueAtom(environmentId)),
        );
        if (prepared === null) return Effect.never;
        return resolveDeviceHubAccess({
          prepared,
          hubBasePath: COMPUTER_SPACE_HTTP_BASE_PATH,
        }).pipe(
          Effect.map((access): ComputerSpaceMobileAccess => {
            const httpBase = access.httpBase.replace(/\/$/, "");
            const statusUrl = environmentEndpointUrl(
              prepared.httpBaseUrl,
              COMPUTER_SPACE_STATUS_PATH,
            );
            const mediaWsUrl = environmentEndpointUrl(
              prepared.httpBaseUrl,
              COMPUTER_SPACE_MEDIA_PATH,
            ).replace(/^http/, "ws");
            return {
              httpBase,
              statusUrl,
              mediaWsUrl,
              query: access.query,
              credentials: access.credentials,
            };
          }),
        );
      })
      .pipe(Atom.withLabel(`mobile-computer-space-access:${environmentId}`)),
  ),
);

export function useComputerSpaceAccess(environmentId: EnvironmentId, viewer: string) {
  const prepared = usePreparedConnection(environmentId);
  const query = useEnvironmentQuery(computerSpaceAccessAtom(environmentId)(viewer));
  const access = query.data && query.error === null && Option.isSome(prepared) ? query.data : null;
  return { access, error: query.error, refresh: query.refresh };
}
