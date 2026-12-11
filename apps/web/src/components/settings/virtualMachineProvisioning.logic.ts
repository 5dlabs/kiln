import {
  DEFAULT_VIRTUAL_MACHINE_CONTROLLER_URL,
  formatVirtualMachinePhaseLabel,
  normalizeVirtualMachineName,
  parseVirtualMachineControllerUrl,
  parseVirtualMachineProvisioningInput,
  provisionVirtualMachine,
  VIRTUAL_MACHINE_PRESETS,
  type ParsedVirtualMachineProvisioningInput,
  type VirtualMachinePreset,
  type VirtualMachinePresetId,
  type VirtualMachineProvisioningPhase,
  type VirtualMachineProvisioningStatus,
} from "@t3tools/client-runtime/virtual-machine-provisioning";

import { parseRemotePairingFields } from "./ConnectionsSettings.logic";

export {
  DEFAULT_VIRTUAL_MACHINE_CONTROLLER_URL,
  formatVirtualMachinePhaseLabel,
  normalizeVirtualMachineName,
  parseVirtualMachineControllerUrl,
  parseVirtualMachineProvisioningInput,
  VIRTUAL_MACHINE_PRESETS,
  type ParsedVirtualMachineProvisioningInput,
  type VirtualMachinePreset,
  type VirtualMachinePresetId,
  type VirtualMachineProvisioningPhase,
  type VirtualMachineProvisioningStatus,
};

export async function provisionVirtualMachineEnvironment(
  input: ParsedVirtualMachineProvisioningInput,
  options: {
    readonly fetchImpl?: typeof globalThis.fetch;
    readonly signal?: AbortSignal;
    readonly pollIntervalMs?: number;
    readonly maxPolls?: number;
    readonly onStatusChange?: (status: VirtualMachineProvisioningStatus) => void;
  } = {},
): Promise<{
  readonly id: string;
  readonly name: string;
  readonly pairing: ReturnType<typeof parseRemotePairingFields>;
}> {
  const result = await provisionVirtualMachine(input, options);
  return {
    id: result.id,
    name: result.name,
    pairing: parseRemotePairingFields({
      host: result.hostUrl,
      pairingCode: result.pairingCode,
    }),
  };
}
