import type { ChangeRequestTerminology } from "@t3tools/client-runtime/source-control-clients";

import { checkoutFailureDescription, isBranchInProjectCheckout } from "./pullRequestDetail.logic";

export function offHeadPullRequestCheckoutToast(terminology: ChangeRequestTerminology) {
  return {
    type: "warning",
    title: "Checked out, but not confirmed on the latest commit",
    description: `This checkout could not be confirmed at the ${terminology.singular}'s latest commit, so its code may differ. Local commits or uncommitted work keep a checkout where it is.`,
  } as const;
}

/**
 * A failed worktree checkout. When the branch is already in the project folder, offer to work
 * there: it is the user's choice, because something else may be using that folder.
 */
export function pullRequestCheckoutFailureToast(
  failure: unknown,
  terminology: ChangeRequestTerminology,
  workInProjectFolder: (() => void) | null,
) {
  const offer = workInProjectFolder !== null && isBranchInProjectCheckout(failure);
  return {
    type: "error",
    title: offer
      ? `The ${terminology.singular}'s branch is in the project folder`
      : `Could not prepare the ${terminology.singular} checkout`,
    description: checkoutFailureDescription(failure),
    ...(offer
      ? { actionProps: { children: "Work in project folder", onClick: workInProjectFolder } }
      : {}),
  } as const;
}
