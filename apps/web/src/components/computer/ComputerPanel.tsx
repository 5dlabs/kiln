import type { ScopedThreadRef } from "@t3tools/contracts";

import { ComputerSpaceViewer } from "./ComputerSpaceViewer";

export interface ComputerPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
  readonly maximized?: boolean;
  readonly onToggleMaximized?: () => void;
}

export function ComputerPanel({
  threadRef,
  visible,
  maximized,
  onToggleMaximized,
}: ComputerPanelProps) {
  return (
    <ComputerSpaceViewer
      environmentId={threadRef.environmentId}
      visible={visible}
      surfaceTone="t3"
      {...(maximized !== undefined ? { expanded: maximized } : {})}
      {...(onToggleMaximized !== undefined ? { onToggleExpanded: onToggleMaximized } : {})}
    />
  );
}
