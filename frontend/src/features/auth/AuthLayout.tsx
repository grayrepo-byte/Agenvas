import { Field, FieldDescription, FieldLabel } from "../../shared/ui/primitives/field";
import { t, useLocale } from "../../shared/i18n";
import { type ComponentProps, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../shared/api/client";
import { Notice } from "../../shared/ui/PagePrimitives";
import directorArt from "../../assets/brand/director-at-dusk.webp";
import { Button } from "../../shared/ui/primitives/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../shared/ui/primitives/input-group";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import "./AuthPages.css";
import { LanguageSelect } from "../../shared/i18n/LanguageSelect";
import { Eye, EyeSlash, FilmStrip, ImageSquare, LockSimple, MusicNotes, TextT, User } from "../../shared/ui/icons";

/** Public entry screens introduce the studio while keeping credentials in one compact panel. */
export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  useLocale();
  return (
    <main className="auth-page app-theme">
      <section className="auth-introduction" aria-labelledby="auth-introduction-title">
        <img className="auth-art" src={directorArt} alt="" fetchPriority="high" draggable={false} />
        <BrandLogo />
        <div className="auth-caption">
          <h2 id="auth-introduction-title">{t("auth.shared.studioTitle")}</h2>
          <p>{t("auth.shared.studioDescription")}</p>
          <ul className="auth-capabilities">
            <li>
              <TextT size={16} aria-hidden="true" />
              {t("common.text")}
            </li>
            <li>
              <ImageSquare size={16} aria-hidden="true" />
              {t("common.image")}
            </li>
            <li>
              <FilmStrip size={16} aria-hidden="true" />
              {t("common.video")}
            </li>
            <li>
              <MusicNotes size={16} aria-hidden="true" />
              {t("common.audio")}
            </li>
          </ul>
        </div>
      </section>
      <LanguageSelect />
      <section className="auth-card" aria-labelledby="auth-title">
        <header className="auth-card-heading">
          <h1 id="auth-title">{title}</h1>
          {description ? <p>{description}</p> : null}
        </header>
        {children}
      </section>
    </main>
  );
}

/** Keep the native input and its value mounted through visibility and language changes. */
export function AuthField({
  label,
  hint,
  type = "text",
  disabled,
  ...props
}: Omit<ComponentProps<typeof InputGroupInput>, "ref"> & { label: string; hint?: string }) {
  useLocale();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  const password = type === "password";
  const revealed = password && visible && !disabled;
  const Icon = password ? LockSimple : User;
  const VisibilityIcon = revealed ? EyeSlash : Eye;
  const toggleLabel = revealed ? t("auth.shared.hidePassword") : t("auth.shared.showPassword");
  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    // An implicit submission can disable the input before the browser sends blur.
    const form = input.current?.form;
    form?.addEventListener("submit", hide);
    window.addEventListener("blur", hide);
    return () => {
      form?.removeEventListener("submit", hide);
      window.removeEventListener("blur", hide);
    };
  }, [visible]);
  return (
    <Field data-disabled={disabled}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setVisible(false);
        }}
      >
        <InputGroupInput
          {...props}
          ref={input}
          id={id}
          disabled={disabled}
          aria-describedby={hint ? id + "-hint" : undefined}
          autoCapitalize="none"
          spellCheck={false}
          type={revealed ? "text" : type}
        />
        <InputGroupAddon aria-hidden>
          <Icon />
        </InputGroupAddon>
        {password ? (
          <InputGroupAddon align="inline-end">
            <Button
              size="icon-sm"
              variant="ghost"
              type="button"
              aria-label={toggleLabel}
              title={toggleLabel}
              disabled={disabled}
              aria-controls={id}
              onMouseDown={event => {
                // Keep the caret in the password when the pointer toggles visibility.
                event.preventDefault();
                input.current?.focus({ preventScroll: true });
              }}
              onClick={() => setVisible(current => !current)}
            >
              <VisibilityIcon aria-hidden />
            </Button>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      {hint ? <FieldDescription id={id + "-hint"}>{hint}</FieldDescription> : null}
    </Field>
  );
}

export function FormError({ error }: { error: Error }) {
  useLocale();
  return <Notice tone="danger">{error instanceof ApiError ? error.message : t("auth.shared.requestFailed")}</Notice>;
}
