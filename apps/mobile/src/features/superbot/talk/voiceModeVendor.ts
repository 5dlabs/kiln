import type { ComponentType, ReactNode } from "react";

import { PrivateVoiceMode, PrivateVoiceModeComposer } from "./voiceModeAdapter";

import type { SuperbotTalkPhase } from "./superbotTalk.logic";

export interface VoiceModeVendorProps {
  readonly phase: SuperbotTalkPhase;
  readonly caption: string | null;
  readonly onInterrupt: () => void;
  readonly appearance: "orb" | "mascot";
}

export interface VoiceModeComposerProps {
  readonly text: string;
  readonly onChangeText: (text: string) => void;
  readonly onChangeSelection: (selection: { start: number; end: number }) => void;
  readonly attachmentControl: ReactNode;
  readonly hasAttachments: boolean;
  readonly editable: boolean;
  readonly canSend: boolean;
  readonly onSend: () => void;
}

export const VoiceModeVendor: ComponentType<VoiceModeVendorProps> = PrivateVoiceMode;
export const VoiceModeComposerVendor: ComponentType<VoiceModeComposerProps> =
  PrivateVoiceModeComposer;
export const hasVoiceModeVendor = () =>
  __DEV__ && process.env.EXPO_PUBLIC_ENABLE_PRIVATE_BEUI_VOICE_MODE === "1";
