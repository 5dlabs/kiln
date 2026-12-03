import { requireOptionalNativeModule } from "expo";
import { shareAsync, type SharingOptions } from "expo-sharing";

const NativeControls = requireOptionalNativeModule<{
  shareFileFromSource(uri: string, title: string, sourceIdentifier: string): Promise<void>;
}>("T3NativeControls");

export function shareFileFromSource(
  uri: string,
  options: SharingOptions,
  sourceIdentifier: string,
) {
  if (!NativeControls) {
    return shareAsync(uri, options);
  }
  return NativeControls.shareFileFromSource(uri, options.dialogTitle ?? "", sourceIdentifier);
}
