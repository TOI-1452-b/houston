// Mission checkbox (docs/design/hallmark-theme.md § 5): 16px, 4px radius, 1.5px edge; checked = blue fill (the system recorded it).
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

export function Checkbox({ className, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <span className={cn("relative inline-grid size-4 shrink-0 place-items-center", className)}>
      <input
        type="checkbox"
        {...rest}
        className="peer border-border-strong bg-inner checked:border-blue checked:bg-blue rounded-chip col-start-1 row-start-1 m-0 size-4 cursor-pointer appearance-none border-[1.5px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
      />
      <Check
        size={12}
        strokeWidth={3}
        aria-hidden
        className="text-card pointer-events-none col-start-1 row-start-1 opacity-0 peer-checked:opacity-100"
      />
    </span>
  );
}
