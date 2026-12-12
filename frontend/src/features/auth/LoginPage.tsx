import { ArrowRight } from "@/shared/ui/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { login } from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import { FieldGroup } from "../../shared/ui/primitives/field";
import { AuthField, AuthLayout, FormError } from "./AuthLayout";
import { useCanvasStore } from "../canvas/canvasStore";

/** Administrator login backed by the server-side JDBC session. */
export function LoginPage() {
  useLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [loginName, setLoginName] = useState("admin");
  const [password, setPassword] = useState("");
  const loginRequest = useMutation({
    mutationFn: login,
    onSuccess: user => {
      useCanvasStore.getState().clearTextGenerationDrafts();
      useCanvasStore.getState().clearMediaRunIntents();
      queryClient.setQueryData(["auth", "me"], user);
      navigate("/projects", { replace: true });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loginRequest.isPending) return;
    loginRequest.mutate({ loginName, password });
  }

  return (
    <AuthLayout title={t("auth.login.title")}>
      <form className="ui-form" onSubmit={submit} aria-busy={loginRequest.isPending}>
        <FieldGroup>
          <AuthField
            label={t("auth.login.username")}
            autoComplete="username"
            disabled={loginRequest.isPending}
            required
            value={loginName}
            onChange={event => setLoginName(event.target.value)}
          />
          <AuthField
            label={t("auth.login.password")}
            autoComplete="current-password"
            disabled={loginRequest.isPending}
            required
            type="password"
            value={password}
            onChange={event => setPassword(event.target.value)}
          />
        </FieldGroup>
        {loginRequest.error ? <FormError error={loginRequest.error} /> : null}
        <Button variant="default" loading={loginRequest.isPending} type="submit">
          {loginRequest.isPending ? t("auth.login.submitting") : t("auth.login.submit")}
          <ArrowRight data-icon="inline-end" aria-hidden />
        </Button>
      </form>
      <p className="auth-footer">
        {t("auth.login.setupPrompt")}
        <Link to="/setup">{t("auth.login.setupLink")}</Link>
      </p>
    </AuthLayout>
  );
}
