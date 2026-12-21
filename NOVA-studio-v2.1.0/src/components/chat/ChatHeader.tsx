import { useEffect, useState } from "react";
import { History, Monitor, PanelLeftOpen, Settings, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "../../i18n";

interface ChatHeaderProps {
  isGenerating: boolean;
  onOpenSettings: () => void;
  onOpenVisualEditor?: () => void;
  onOpenPermissionActivity?: () => void;
  permissionActivityCount?: number;
  onToggleSessionList: () => void;
  onOpenSnapshotHistory: () => void;
  snapshotCount: number;
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

export function ChatHeader({
  isGenerating,
  onOpenSettings,
  onOpenVisualEditor,
  onToggleSessionList,
  onOpenSnapshotHistory,
  onOpenPermissionActivity,
  permissionActivityCount = 0,
  snapshotCount,
}: ChatHeaderProps) {
  const t = useT();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!isGenerating) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const update = () =>
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b bg-background px-3">
      <div className="flex min-w-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleSessionList}
              disabled={isGenerating}
              aria-label={t.header.sessions}
              className="h-8 w-8 shrink-0"
            >
              <PanelLeftOpen size={18} aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t.header.sessions}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              data-settings-focus-fallback="true"
              onClick={onOpenSettings}
              disabled={isGenerating}
              aria-label={t.header.settings}
              className="h-8 w-8 shrink-0"
            >
              <Settings size={18} aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t.header.settings}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onOpenVisualEditor?.()}
              disabled={isGenerating}
              aria-label="Визуальный редактор"
              className="h-8 w-8 shrink-0"
            >
              <Monitor size={18} aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Визуальный редактор</TooltipContent>
        </Tooltip>
        {isGenerating ? (
          <span
            className="ml-2 font-mono text-xs tabular-nums text-muted-foreground"
            role="timer"
            aria-live="off"
            aria-label={`Время выполнения: ${formatElapsed(elapsedSeconds)}`}
          >
            {formatElapsed(elapsedSeconds)}
          </span>
        ) : null}
      </div>
      {onOpenPermissionActivity && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={onOpenPermissionActivity}
              disabled={isGenerating || permissionActivityCount === 0}
              aria-label="View permission activity"
              className="h-8 w-8 shrink-0"
            >
              <ShieldCheck size={18} aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>View permission activity</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={onOpenSnapshotHistory}
            disabled={isGenerating || snapshotCount === 0}
            aria-label={t.snapshots.open}
            className="h-8 w-8 shrink-0"
          >
            <History size={18} aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t.snapshots.open}</TooltipContent>
      </Tooltip>
    </header>
  );
}
