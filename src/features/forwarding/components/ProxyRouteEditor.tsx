import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import type { ProxyRouteMode } from "../model/proxy";

import type { useProxySection } from "./useProxySection";
export function ProxyRouteEditor({
  model,
}: {
  model: NonNullable<ReturnType<typeof useProxySection>>;
}) {
  const { routeDraft, t, formId, saveRoute, setRouteDraft, setFormError, formError, busy } = model;
  return (
    <>
      {routeDraft ? (
        <form
          className="proxy-editor proxy-editor--route"
          onSubmit={(event) => {
            event.preventDefault();
            saveRoute();
          }}
        >
          <h4>{t(routeDraft.id ? "proxy.editRoute" : "proxy.addRoute")}</h4>
          <div className="proxy-editor__grid">
            <Field label={t("proxy.name")} htmlFor={`${formId}-route-name`}>
              <Input
                id={`${formId}-route-name`}
                value={routeDraft.name}
                onChange={(event) => setRouteDraft({ ...routeDraft, name: event.target.value })}
              />
            </Field>
            <Field label={t("proxy.modeLabel")} htmlFor={`${formId}-mode`}>
              <Select
                id={`${formId}-mode`}
                label={t("proxy.modeLabel")}
                value={routeDraft.mode}
                options={(["group", "dedicated"] as ProxyRouteMode[]).map((value) => ({
                  value,
                  label: t(`proxy.mode.${value}`),
                }))}
                onChange={(value) =>
                  setRouteDraft({
                    ...routeDraft,
                    mode: value as ProxyRouteMode,
                    bindHost: value === "dedicated" ? (routeDraft.bindHost ?? "127.0.0.1") : null,
                    bindPort: value === "dedicated" ? (routeDraft.bindPort ?? 1081) : null,
                  })
                }
              />
            </Field>
            <Field
              label={t("proxy.matchHost")}
              htmlFor={`${formId}-match`}
              hint={t("proxy.matchHint")}
              hintPresentation="tooltip"
            >
              <Input
                id={`${formId}-match`}
                value={routeDraft.matchHost}
                onChange={(event) =>
                  setRouteDraft({ ...routeDraft, matchHost: event.target.value })
                }
              />
            </Field>
            <Field
              label={t("proxy.matchPorts")}
              htmlFor={`${formId}-match-port`}
              hint={t("proxy.matchPortsHint")}
              hintPresentation="tooltip"
            >
              <Input
                id={`${formId}-match-port`}
                placeholder="80, 443, 8000-8010"
                value={routeDraft.matchPortInput}
                onChange={(event) => {
                  setRouteDraft({ ...routeDraft, matchPortInput: event.target.value });
                  setFormError(null);
                }}
              />
            </Field>
            <Field label={t("proxy.targetHost")} htmlFor={`${formId}-target`}>
              <Input
                id={`${formId}-target`}
                value={routeDraft.targetHost}
                onChange={(event) =>
                  setRouteDraft({ ...routeDraft, targetHost: event.target.value })
                }
              />
            </Field>
            <Field label={t("proxy.targetPort")} htmlFor={`${formId}-target-port`}>
              <Input
                id={`${formId}-target-port`}
                type="number"
                min={1}
                max={65535}
                placeholder={t("proxy.keepRequestedPort")}
                value={routeDraft.targetPort ?? ""}
                onChange={(event) =>
                  setRouteDraft({
                    ...routeDraft,
                    targetPort: event.target.value === "" ? null : Number(event.target.value),
                  })
                }
              />
            </Field>
            {routeDraft.mode === "dedicated" ? (
              <>
                <Field
                  label={t("proxy.bindHost")}
                  htmlFor={`${formId}-bind`}
                  hint={t("proxy.bindHint")}
                  hintPresentation="tooltip"
                >
                  <Input
                    id={`${formId}-bind`}
                    value={routeDraft.bindHost ?? "127.0.0.1"}
                    onChange={(event) =>
                      setRouteDraft({ ...routeDraft, bindHost: event.target.value })
                    }
                  />
                </Field>
                <Field label={t("proxy.bindPort")} htmlFor={`${formId}-bind-port`}>
                  <Input
                    id={`${formId}-bind-port`}
                    type="number"
                    min={1}
                    max={65535}
                    value={routeDraft.bindPort ?? ""}
                    onChange={(event) =>
                      setRouteDraft({
                        ...routeDraft,
                        bindPort: event.target.value ? Number(event.target.value) : null,
                      })
                    }
                  />
                </Field>
              </>
            ) : null}
          </div>
          {formError ? (
            <p role="alert" className="td-field__error">
              {formError}
            </p>
          ) : null}
          <div className="proxy-editor__actions">
            <Button
              variant="ghost"
              onClick={() => {
                setRouteDraft(null);
                setFormError(null);
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={
                busy ||
                !routeDraft.matchHost.trim() ||
                !routeDraft.targetHost.trim() ||
                (routeDraft.mode === "dedicated" && (!routeDraft.bindHost || !routeDraft.bindPort))
              }
            >
              {t("common.save")}
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}
