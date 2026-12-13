/** Which frame the Studio viewer should show. A reopened take wins; otherwise
 * an in-flight job keeps the aspect it was sent with, even if the controls
 * have since moved. Idle falls back to the control, then 16:9. */
export function viewerAspect({
  pending,
  pendingAspect,
  controlAspect,
  status,
  submittedAspect,
}: {
  pending: boolean;
  pendingAspect?: string;
  controlAspect?: string;
  status: string;
  submittedAspect?: string;
}): string {
  const fallback = controlAspect ?? "16:9";
  if (pending) return pendingAspect ?? fallback;
  if (status !== "idle") return submittedAspect ?? fallback;
  return fallback;
}
