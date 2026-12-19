import { ArrowCounterClockwise, Check, Cursor, GearSix, LinkSimple, SlidersHorizontal, X } from "@/shared/ui/icons";
import { useId, useState, type ReactNode } from "react";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "../../shared/ui/primitives/field";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "../../shared/ui/primitives/popover";
import { Switch } from "../../shared/ui/primitives/switch";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/primitives/toggle-group";
import { ToolHint, useCanvasPopupFocus } from "./CanvasToolMenu";
import {
  CANVAS_BACKGROUNDS,
  CANVAS_SPACING,
  DEFAULT_CANVAS_DISPLAY_PREFERENCES,
  type useCanvasDisplayPreferences,
} from "./useCanvasDisplayPreferences";
import "./CanvasSettingsMenu.css";

function SettingSwitch({
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal" className="canvas-setting" data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={id}>
        <span id={id + "-title"}>{title}</span>
        {hint ? <small id={id + "-hint"}>{hint}</small> : null}
      </FieldLabel>
      <Switch
        id={id}
        aria-labelledby={id + "-title"}
        aria-describedby={hint ? id + "-hint" : undefined}
        disabled={disabled}
        checked={checked}
        onCheckedChange={onChange}
      />
    </Field>
  );
}

function SettingsSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <FieldSet className="canvas-settings-section">
      <FieldLegend variant="label">
        <span>
          {icon}
          {title}
        </span>
      </FieldLegend>
      <FieldGroup>{children}</FieldGroup>
    </FieldSet>
  );
}

export function CanvasSettingsMenu({
  preferences,
  setPreference,
  persistenceError,
  retrySave,
  reset,
  ready,
  editorOpen,
}: ReturnType<typeof useCanvasDisplayPreferences> & { editorOpen: boolean }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const popupFocus = useCanvasPopupFocus();
  const title = t("canvas.settings.title");
  const isDefault = Object.entries(preferences).every(
    ([key, value]) => DEFAULT_CANVAS_DISPLAY_PREFERENCES[key as keyof typeof preferences] === value,
  );
  const isDots = preferences.background === "dots";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="workspace-settings">
        <ToolHint label={title}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="workspace-settings-trigger"
              onFocus={popupFocus.onTriggerFocus}
              aria-label={title}
              disabled={!ready}
            >
              <GearSix size={20} />
            </Button>
          </PopoverTrigger>
        </ToolHint>
        <PopoverContent
          side="right"
          align="center"
          sideOffset={14}
          collisionPadding={{ top: 68, bottom: editorOpen ? 106 : 72, left: 12, right: 12 }}
          data-editing={editorOpen || undefined}
          data-density={preferences.spacing}
          onOpenAutoFocus={event => {
            const selected =
              event.currentTarget instanceof HTMLElement
                ? event.currentTarget.querySelector<HTMLButtonElement>('.canvas-patterns [aria-checked="true"]')
                : null;
            if (selected) {
              event.preventDefault();
              selected.focus({ preventScroll: true });
            }
          }}
          onEscapeKeyDown={popupFocus.onEscapeKeyDown}
          className="workspace-settings-menu nodrag nopan nowheel nokey"
          aria-label={title}
        >
          <PopoverHeader className="canvas-settings-head">
            <PopoverTitle>{title}</PopoverTitle>
            <Button
              variant="ghost"
              size="xs"
              aria-disabled={isDefault}
              onClick={() => {
                if (!isDefault) reset();
              }}
            >
              <ArrowCounterClockwise data-icon="inline-start" />
              {t("canvas.settings.reset")}
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={() => setOpen(false)}>
              <X />
            </Button>
          </PopoverHeader>
          <div className="canvas-settings-body">
            <SettingsSection icon={<SlidersHorizontal />} title={t("canvas.settings.background")}>
              <ToggleGroup
                type="single"
                spacing={2}
                value={preferences.background}
                aria-label={t("canvas.settings.background")}
                className="canvas-patterns"
                onValueChange={value => {
                  const pattern = CANVAS_BACKGROUNDS.find(item => item === value);
                  if (pattern) setPreference("background", pattern);
                }}
              >
                {CANVAS_BACKGROUNDS.map(pattern => (
                  <ToggleGroupItem key={pattern} value={pattern}>
                    <span aria-hidden="true" className="canvas-pattern" data-pattern={pattern}>
                      {preferences.background === pattern ? <Check weight="bold" /> : null}
                    </span>
                    {t(`canvas.settings.${pattern}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <Field
                orientation="horizontal"
                className="canvas-setting"
                data-disabled={preferences.background === "plain" || undefined}
              >
                <span>{t("canvas.settings.spacing")}</span>
                <ToggleGroup
                  type="single"
                  spacing={1}
                  className="canvas-settings-options"
                  aria-label={t("canvas.settings.spacing")}
                  value={String(preferences.spacing)}
                  disabled={preferences.background === "plain"}
                  onValueChange={value => {
                    const spacing = CANVAS_SPACING.find(item => String(item) === value);
                    if (spacing) setPreference("spacing", spacing);
                  }}
                >
                  {CANVAS_SPACING.map(size => (
                    <ToggleGroupItem key={size} value={String(size)}>
                      {t(`canvas.settings.spacing${size}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              <SettingSwitch
                title={t("canvas.settings.dotFeedback")}
                checked={isDots && preferences.dotFeedback}
                disabled={!isDots}
                onChange={enabled => setPreference("dotFeedback", enabled)}
              />
            </SettingsSection>
            <SettingsSection icon={<LinkSimple />} title={t("canvas.settings.connections")}>
              <SettingSwitch
                title={t("canvas.settings.alwaysShowConnections")}
                hint={t("canvas.settings.selectedConnectionsHint")}
                checked={preferences.alwaysShowConnections}
                onChange={enabled => setPreference("alwaysShowConnections", enabled)}
              />
              <SettingSwitch
                title={t("canvas.settings.flowAnimation")}
                hint={t("canvas.settings.flowDirectionHint")}
                checked={preferences.connectionFlowEnabled}
                onChange={enabled => setPreference("connectionFlowEnabled", enabled)}
              />
            </SettingsSection>
            <SettingsSection icon={<Cursor />} title={t("canvas.settings.navigation")}>
              <Field orientation="horizontal" className="canvas-setting">
                <span>{t("canvas.settings.wheel")}</span>
                <ToggleGroup
                  type="single"
                  spacing={1}
                  className="canvas-settings-options"
                  aria-label={t("canvas.settings.wheel")}
                  value={preferences.panOnScroll ? "pan" : "zoom"}
                  onValueChange={value => {
                    if (value) setPreference("panOnScroll", value === "pan");
                  }}
                >
                  <ToggleGroupItem value="zoom">{t("canvas.settings.zoom")}</ToggleGroupItem>
                  <ToggleGroupItem value="pan">{t("canvas.settings.pan")}</ToggleGroupItem>
                </ToggleGroup>
              </Field>
              <SettingSwitch
                title={t("canvas.settings.motion")}
                hint={t("canvas.settings.motionHint")}
                checked={preferences.smoothNavigation}
                onChange={enabled => setPreference("smoothNavigation", enabled)}
              />
            </SettingsSection>
          </div>
          {persistenceError ? (
            <div className="canvas-settings-foot" role="alert">
              {persistenceError}
              <Button variant="outline" size="xs" onClick={retrySave}>
                {t("canvas.settings.retrySave")}
              </Button>
            </div>
          ) : (
            <div className="canvas-settings-foot">
              <Check />
              {t("canvas.settings.storageHint")}
            </div>
          )}
        </PopoverContent>
      </div>
    </Popover>
  );
}
