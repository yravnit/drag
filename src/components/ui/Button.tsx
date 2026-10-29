import { Button as UiButton } from "@ui-sdk/react/button";
import { cn } from "@/lib/cn";

type Variant = "primary" | "outline" | "ghost";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary:
    "border-0 bg-btn text-btn-fg shadow-[0_4px_14px_rgba(0,0,0,0.16)] hover:bg-btn-hover hover:shadow-[0_6px_20px_rgba(0,0,0,0.22)] active:shadow-[0_2px_8px_rgba(0,0,0,0.12)]",
  outline:
    "bg-btn-o text-btn-o-fg border border-btn-o-line hover:bg-btn-o-hover hover:border-line-2",
  ghost: "border-0 bg-transparent text-ink-2 hover:bg-surface-3 hover:text-ink",
};

const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-base",
};

export type ButtonProps = Omit<React.ComponentProps<typeof UiButton>, "className"> & {
  variant?: Variant;
  size?: Size;
  className?: string;
};

/** ui-sdk Button: native semantics plus pending/disabled handling. Styling stays ours. */
export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <UiButton
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-[6px] font-semibold whitespace-nowrap",
        "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out",
        "active:scale-[0.985] active:duration-75 disabled:pointer-events-none disabled:opacity-50",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
}
