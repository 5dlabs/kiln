import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { enrollEnvironmentNamedTalkDevice } from "@t3tools/client-runtime/voice-input";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthNamedTalkDeviceEnrollmentResult,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { runSpeech } from "../voice-input/voiceDestination";

const FALLBACK_ENROLLMENT_ERROR =
  "Could not enroll this device for Named Talk. Confirm the Mac's HTTPS route is reachable and try again.";

function enrollmentErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    if (
      error.name === "NamedTalkProofKeyUnavailableError" ||
      ("_tag" in error && error._tag === "NamedTalkProofKeyUnavailableError")
    ) {
      return error.message;
    }
  }
  return FALLBACK_ENROLLMENT_ERROR;
}

export function ConnectionDeviceProofDetails(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  if (
    !canRead ||
    !canOperate ||
    prepared?.environmentId !== environmentId ||
    prepared.target._tag !== "BearerConnectionTarget" ||
    prepared.target.environmentId !== environmentId ||
    prepared.httpAuthorization?._tag !== "Bearer"
  ) {
    return null;
  }

  let route: URL;
  try {
    route = new URL(prepared.httpBaseUrl);
  } catch {
    return null;
  }
  if (
    route.protocol !== "https:" ||
    route.username ||
    route.password ||
    /^(?:localhost\.?$|127\.|\[::1\]$)/.test(route.hostname)
  ) {
    return null;
  }

  return (
    <NamedTalkEnrollmentPanel
      key={JSON.stringify([environmentId, prepared.target.connectionId, route.origin])}
      environmentId={environmentId}
      origin={route.origin}
      prepared={prepared}
    />
  );
}

function NamedTalkEnrollmentPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly origin: string;
  readonly prepared: PreparedConnection;
}) {
  const [enrolling, setEnrolling] = useState(false);
  const [result, setResult] = useState<AuthNamedTalkDeviceEnrollmentResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const enrollDevice = async () => {
    setEnrolling(true);
    setErrorMessage(null);
    try {
      const enrolled = await runSpeech(
        enrollEnvironmentNamedTalkDevice(props.prepared, { requestOwnerApproval: true }),
      );
      setResult(enrolled);
    } catch (error) {
      setResult(null);
      setErrorMessage(enrollmentErrorMessage(error));
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <View className="gap-2">
      <Text className="text-sm font-t3-bold">Named Talk access</Text>
      <Text className="text-xs text-foreground-muted">
        {props.origin} · Environment {props.environmentId}
      </Text>
      {result?.status === "enrolled" ? (
        <Text accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
          Named Talk is active for this device on {result.host}. Your device&apos;s hardware proof
          key is bound automatically on connect.
        </Text>
      ) : result?.status === "pending_owner_approval" ? (
        <View className="gap-1.5">
          <Text accessibilityLiveRegion="polite" className="text-xs text-foreground">
            {result.isKeyRotation
              ? "Key rotation pending approval on your Mac."
              : "Confirm this code on your Mac in Settings → Connections:"}
          </Text>
          <Text selectable className="font-mono text-base font-t3-bold tracking-widest">
            {result.verificationCode}
          </Text>
          <Text className="text-xs text-foreground-muted">
            Once approved for {result.host}, tap Check status or start Talk directly.
          </Text>
          <Button
            label={enrolling ? "Checking…" : "Check status"}
            disabled={enrolling}
            onPress={enrollDevice}
          />
        </View>
      ) : (
        <>
          <Text className="text-xs text-foreground-muted">
            Device keys bind automatically during Talk-enabled pairing or dynamically on connect.
            For an already-paired device, request one-tap approval on your Mac here.
          </Text>
          <Button
            label={enrolling ? "Enrolling…" : "Enable Named Talk"}
            disabled={enrolling}
            onPress={enrollDevice}
          />
        </>
      )}
      {errorMessage === null ? null : (
        <Text accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
          {errorMessage}
        </Text>
      )}
    </View>
  );
}
