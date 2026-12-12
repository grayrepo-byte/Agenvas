import { Check, GearSix } from "@/shared/ui/icons";
import { useState } from "react";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/primitives/dropdown-menu";
import { ToolHint, useCanvasPopupFocus } from "./CanvasToolMenu";
import type { CanvasDisplayPreferences } from "./useCanvasDisplayPreferences";

export function CanvasSettingsMenu({
  preferences,
  onPreferenceChange,
  persistenceError,
  onRetrySave,
  disabled,
}: {
  preferences: CanvasDisplayPreferences;
  onPreferenceChange: (key: keyof CanvasDisplayPreferences, enabled: boolean) => void;
  persistenceError: string | null;
  onRetrySave: () => void;
  disabled: boolean;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const popupFocus = useCanvasPopupFocus();
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <div className="workspace-settings">
        <ToolHint label={t("canvas.settings.title")}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              className="workspace-settings-trigger"
              onFocus={popupFocus.onTriggerFocus}
              aria-label={t("canvas.settings.title")}
              aria-haspopup="menu"
              aria-expanded={open}
              disabled={disabled}
            >
              <GearSix size={20} />
            </Button>
          </DropdownMenuTrigger>
        </ToolHint>
        {open ? (
          <DropdownMenuContent
            side="right"
            align="end"
            sideOffset={12}
            collisionPadding={12}
            aria-labelledby={undefined}
            onEscapeKeyDown={popupFocus.onEscapeKeyDown}
            className="workspace-settings-menu"
            aria-label={t("canvas.settings.title")}
          >
            <DropdownMenuGroup>
              <p>{t("canvas.settings.connections")}</p>
              <DropdownMenuItem
                role="menuitemcheckbox"
                aria-checked={preferences.alwaysShowConnections}
                onSelect={event => {
                  event.preventDefault();
                  onPreferenceChange("alwaysShowConnections", !preferences.alwaysShowConnections);
                }}
              >
                <span className="workspace-settings-check">
                  {preferences.alwaysShowConnections ? <Check size={14} /> : null}
                </span>
                <span>
                  <strong>{t("canvas.settings.alwaysShowConnections")}</strong>
                  <small>{t("canvas.settings.selectedConnectionsHint")}</small>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                role="menuitemcheckbox"
                aria-checked={preferences.connectionFlowEnabled}
                onSelect={event => {
                  event.preventDefault();
                  onPreferenceChange("connectionFlowEnabled", !preferences.connectionFlowEnabled);
                }}
              >
                <span className="workspace-settings-check">
                  {preferences.connectionFlowEnabled ? <Check size={14} /> : null}
                </span>
                <span>
                  <strong>{t("canvas.settings.flowAnimation")}</strong>
                  <small>{t("canvas.settings.flowDirectionHint")}</small>
                </span>
              </DropdownMenuItem>
              <p>{t("canvas.settings.storageHint")}</p>
              {persistenceError ? (
                <>
                  <p role="alert">{persistenceError}</p>
                  <DropdownMenuItem
                    role="menuitem"
                    onSelect={event => {
                      event.preventDefault();
                      onRetrySave();
                    }}
                  >
                    {t("canvas.settings.retrySave")}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        ) : null}
      </div>
    </DropdownMenu>
  );
}
