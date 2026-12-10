// Building blocks for settings sections in the modal (Claude Desktop style): a block with a title,
// and rows of "title + one-line description" on the left with the control on the right.
import { cn } from "@/lib/cn";

/** A group of rows with an optional title, description and action (top right). */
export function SettingsBlock({
  id,
  title,
  description,
  action,
  children,
  className,
}: {
  id?: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      data-settings-block=""
      aria-label={typeof title === "string" ? title : undefined}
      className={cn("flex min-w-0 flex-col gap-3", className)}
    >
      {(title || action) && (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            {title && <h4 className="m-0 text-[15px] font-medium">{title}</h4>}
            {description && <p className="text-muted m-0 text-[13px] leading-snug text-pretty">{description}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** One setting: label and description left, control right. Stacks on phones. */
export function SettingRow({
  id,
  title,
  description,
  htmlFor,
  children,
  className,
}: {
  id?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** The control's id, so clicking the title focuses it. */
  htmlFor?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const Title = htmlFor ? "label" : "span";
  return (
    <div
      id={id}
      className={cn(
        "border-line flex min-w-0 flex-col gap-2 border-t py-3.5 first:border-t-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <Title htmlFor={htmlFor} className="text-[14px]">
          {title}
        </Title>
        {description && <span className="text-muted text-[13px] leading-snug text-pretty">{description}</span>}
      </div>
      {children && (
        <div className="flex min-w-0 shrink-0 items-center gap-2 sm:max-w-[60%] sm:justify-end">{children}</div>
      )}
    </div>
  );
}

/** Small muted note under a section's title ("Keys are stored encrypted"). */
export function SettingsNote({ children }: { children: React.ReactNode }) {
  return <p className="text-muted m-0 text-[13px]">{children}</p>;
}
