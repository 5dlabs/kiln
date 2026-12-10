import { describe, expect, it, vi } from "vite-plus/test";

import {
  normalizeVirtualMachineName,
  parseVirtualMachineControllerUrl,
  parseVirtualMachineProvisioningInput,
  provisionVirtualMachineEnvironment,
} from "./virtualMachineProvisioning.logic";

describe("virtualMachineProvisioning.logic", () => {
  it("normalizes VM names and validates controller URLs", () => {
    expect(normalizeVirtualMachineName("  Omarchy Dev 01! ")).toBe("omarchy-dev-01");
    expect(normalizeVirtualMachineName("   ")).toBeNull();

    expect(parseVirtualMachineControllerUrl("spaces.hedgehogtrader.ai/")).toBe(
      "https://spaces.hedgehogtrader.ai",
    );
    expect(parseVirtualMachineControllerUrl("http://127.0.0.1:8090/")).toBe(
      "http://127.0.0.1:8090",
    );
    expect(() => parseVirtualMachineControllerUrl("http://spaces.hedgehogtrader.ai")).toThrow(
      /HTTPS/i,
    );
    expect(() =>
      parseVirtualMachineProvisioningInput({
        controllerUrl: "https://spaces.hedgehogtrader.ai",
        name: "!!!",
        preset: "standard",
        persistentWorkspace: true,
      }),
    ).toThrow(/letter or number/i);
  });

  it("posts to /v1/environments, polls phases, and returns pairing fields when ready", async () => {
    const fetchImpl = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "vm-01",
            name: "omarchy-dev-01",
            phase: "provisioning",
            message: "Applying OmarchySpace CR",
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "vm-01",
            name: "omarchy-dev-01",
            phase: "booting",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "vm-01",
            name: "omarchy-dev-01",
            phase: "ready",
            hostUrl: "https://omarchy-dev-01.hedgehogtrader.ai",
            pairingCode: "PAIR1234",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const observedPhases: Array<string> = [];
    const result = await provisionVirtualMachineEnvironment(
      parseVirtualMachineProvisioningInput({
        controllerUrl: "https://spaces.hedgehogtrader.ai",
        controllerToken: "secret-token",
        name: "Omarchy Dev 01",
        preset: "standard",
        persistentWorkspace: true,
      }),
      {
        fetchImpl,
        pollIntervalMs: 0,
        onStatusChange: (status) => observedPhases.push(status.phase),
      },
    );

    expect(observedPhases).toEqual(["provisioning", "booting", "ready"]);
    expect(result.name).toBe("omarchy-dev-01");
    expect(result.pairing).toEqual({
      host: "https://omarchy-dev-01.hedgehogtrader.ai",
      pairingCode: "PAIR1234",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://spaces.hedgehogtrader.ai/v1/environments");
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(
      "https://spaces.hedgehogtrader.ai/v1/environments/vm-01",
    );
  });

  it("surfaces descriptive errors on 404 controller responses and failed VM phases", async () => {
    const notFoundFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));

    await expect(
      provisionVirtualMachineEnvironment(
        parseVirtualMachineProvisioningInput({
          controllerUrl: "https://spaces.hedgehogtrader.ai",
          name: "",
          preset: "small",
          persistentWorkspace: false,
        }),
        { fetchImpl: notFoundFetch, pollIntervalMs: 0 },
      ),
    ).rejects.toThrow(/\/v1\/environments/);

    const failedFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "vm-02",
          name: "vm-02",
          phase: "failed",
          message: "Insufficient cluster memory for 8Gi guest.",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(
      provisionVirtualMachineEnvironment(
        parseVirtualMachineProvisioningInput({
          controllerUrl: "https://spaces.hedgehogtrader.ai",
          name: "vm-02",
          preset: "large",
          persistentWorkspace: true,
        }),
        { fetchImpl: failedFetch, pollIntervalMs: 0 },
      ),
    ).rejects.toThrow(/Insufficient cluster memory/);
  });
});
