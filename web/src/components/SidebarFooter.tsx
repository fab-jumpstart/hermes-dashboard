import { Typography } from "@/components/NouiTypography";
import { useSidebarStatus } from "@/hooks/useSidebarStatus";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";

export function SidebarFooter() {
  const status = useSidebarStatus();
  const { t } = useI18n();

  return (
    <div
      className={cn(
        "hermes-js-sidebar__footer",
        "flex shrink-0 items-center justify-between gap-2",
        "px-5 py-2.5",
        "border-t border-border",
      )}
    >
      <Typography
        className="font-mono-ui text-[0.72rem] tabular-nums text-muted-foreground lowercase"
      >
        {status?.version != null ? `v${status.version}` : "—"}
      </Typography>

      <a
        href="https://nousresearch.com"
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          "font-sans text-[0.72rem] font-semibold tracking-normal text-muted-foreground",
          "transition-colors hover:text-foreground",
          "focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        )}
      >
        {t.app.footer.org}
      </a>
    </div>
  );
}
