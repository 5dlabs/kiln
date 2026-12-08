import { cn } from "~/lib/utils";

export function BrandWordmark(props: { readonly className?: string }) {
  return <span className={cn("font-semibold tracking-tight", props.className)}>Lens-Rig</span>;
}
