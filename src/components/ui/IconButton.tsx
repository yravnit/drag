import { Button as UiButton } from "@ui-sdk/react/button";
import { cn } from "@/lib/cn";

const SIZES = {
  sm: "size-7",
  md: "size-8",
  lg: "size-9",
} as const;

export type IconButtonProps = Omit<React.ComponentProps<typeof UiButton>, "className"> & {
  size?: keyof typeof SIZES;
  /** Renders the pressed/active treatment. Use for toggles, not for one-shot actions. */
  active?: boolean;
  className?: string;
};

export function IconButton({
  size = "md",
  active = false,
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <UiButton
      type={type}
      aria-pressed={active || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[6px] border-0 p-0 transition-colors duration-150",
        active
          ? "bg-accent-soft text-accent-ink"
          : "bg-transparent text-chat-ink-3 hover:bg-chat-3 hover:text-chat-ink",
        "disabled:pointer-events-none disabled:opacity-50",
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
}
