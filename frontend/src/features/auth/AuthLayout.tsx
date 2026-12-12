import { Field, FieldLabel } from "../../shared/ui/primitives/field";
import { t, useLocale } from "../../shared/i18n";
import type { ReactNode } from "react";
import { ApiError } from "../../shared/api/client";
import { Notice } from "../../shared/ui/PagePrimitives";
import { StudioWave } from "../../shared/ui/StudioWave";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import "./AuthPages.css";
import { LanguageSelect } from "../../shared/i18n/LanguageSelect";
import { FilmStrip, ImageSquare, MusicNotes, TextT } from "../../shared/ui/icons";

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
      <header className="auth-topbar">
        <div className="auth-brand">
          <BrandLogo />
        </div>
        <LanguageSelect />
      </header>
      <div className="auth-layout">
        <section className="auth-introduction" aria-labelledby="auth-introduction-title">
          <div className="auth-wave" aria-hidden="true">
            <StudioWave />
            <span className="auth-viewfinder">
              <span className="ui-frame-corners" />
            </span>
          </div>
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
        </section>
        <section className="auth-card" aria-labelledby="auth-title">
          <header className="auth-card-heading">
            <h1 id="auth-title">{title}</h1>
            {description ? <p>{description}</p> : null}
          </header>
          {children}
        </section>
      </div>
    </main>
  );
}

export function AuthField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  useLocale();
  return (
    <Field>
      <FieldLabel className="ui-field block">
        <span>{label}</span>
        {children}
        {hint ? <small>{hint}</small> : null}
      </FieldLabel>
    </Field>
  );
}

export function FormError({ error }: { error: Error }) {
  useLocale();
  return <Notice tone="danger">{error instanceof ApiError ? error.message : t("auth.shared.requestFailed")}</Notice>;
}
