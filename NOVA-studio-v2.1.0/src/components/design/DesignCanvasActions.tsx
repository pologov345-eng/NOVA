import {
  FolderOutput,
  MoreHorizontal,
  Palette,
  ScanEye,
  ScanSearch,
  Shapes,
} from "lucide-react";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { PreviewDeviceSelector } from "../code-viewer/ViewToolbar";
import { useT } from "../../i18n";
import type { PreviewView } from "../../types";
import type { PreviewCaptureScope } from "../../lib/design/preview-runtime";

export function DesignCanvasActions({
  device,
  onDevice,
  onSystems,
  onTokens,
  onReview,
  onExport,
  onAnnotate,
  annotationUnavailableReason,
  busy,
}: {
  device: PreviewView;
  onDevice: (view: PreviewView) => void;
  onSystems?: () => void;
  onTokens: () => void;
  onReview?: () => void;
  onExport?: () => void;
  onAnnotate?: (scope: PreviewCaptureScope) => void;
  annotationUnavailableReason?: string;
  busy: boolean;
}) {
  const t = useT();
  const items = [
    { label: t.toolbar.designSystem, icon: Palette, action: onSystems },
    { label: t.toolbar.designTokens, icon: Shapes, action: onTokens },
    { label: t.toolbar.reviewDesign, icon: ScanSearch, action: onReview },
    { label: t.toolbar.exportDirectory, icon: FolderOutput, action: onExport },
  ].filter((item) => item.action);
  return (
    <>
      {items.map((item) => (
        <Tooltip key={item.label}>
          <TooltipTrigger asChild>
            <Button
              className="hidden xl:inline-flex"
              size="icon-sm"
              variant="ghost"
              aria-label={item.label}
              disabled={busy}
              onClick={item.action}
            >
              <item.icon size={16} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{item.label}</TooltipContent>
        </Tooltip>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="inline-flex xl:hidden"
            variant="ghost"
            size="icon-sm"
            aria-label={t.designCanvas.more}
          >
            <MoreHorizontal size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {items.map((item) => (
            <DropdownMenuItem
              key={item.label}
              disabled={busy}
              onSelect={item.action}
            >
              <item.icon size={16} />
              {item.label}
            </DropdownMenuItem>
          ))}
          {onAnnotate && (
            <>
              <DropdownMenuItem
                disabled={busy || Boolean(annotationUnavailableReason)}
                onSelect={() => onAnnotate("viewport")}
              >
                <ScanEye size={16} /> {t.annotation.viewport}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy || Boolean(annotationUnavailableReason)}
                onSelect={() => onAnnotate("full-page")}
              >
                <ScanEye size={16} /> {t.annotation.fullPage}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {onAnnotate && (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  className="hidden xl:inline-flex gap-2 px-2.5"
                  size="sm"
                  variant="outline"
                  aria-label={t.annotation.title}
                  disabled={busy || Boolean(annotationUnavailableReason)}
                >
                  <ScanEye size={16} />
                  <span>{t.annotation.title}</span>
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{annotationUnavailableReason || t.annotation.title}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={busy || Boolean(annotationUnavailableReason)}
              onSelect={() => onAnnotate("viewport")}
            >
              <ScanEye size={15} /> {t.annotation.viewport}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || Boolean(annotationUnavailableReason)}
              onSelect={() => onAnnotate("full-page")}
            >
              <ScanEye size={15} /> {t.annotation.fullPage}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <PreviewDeviceSelector value={device} onChange={onDevice} />
    </>
  );
}
