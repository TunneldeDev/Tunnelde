import { localizeConfiguration } from "../data/localization";
import type { ConfigurationPlugin, ConfigurationServices } from "../data/services";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { ConfigurationField } from "./ConfigurationField";
import { ConfigurationBackupsView } from "./ConfigurationBackupsView";
import { useConfigurationModel } from "../runtime/useConfigurationModel";
import { matchingConfigurationFields } from "../data/search";
import { useLayoutEffect } from "react";

export function ConfigurationFormView({
  plugin,
  query,
  visible,
  services,
  groupId,
}: {
  plugin: ConfigurationPlugin;
  services: ConfigurationServices;
  query: string;
  groupId?: string;
  visible: boolean;
}) {
  const { t, i18n } = useTranslation();
  const model = useConfigurationModel(plugin, visible, services);
  const { confirm } = services;
  const { snapshot, draft, pending, dirty, error, outdated, invalid } = model;
  const presentation = localizeConfiguration(plugin, i18n.language, snapshot?.schema);
  const fields = matchingConfigurationFields(plugin, query, i18n.language);
  useLayoutEffect(() => {
    if (!groupId) return;
    const target = document.getElementById(`settings-plugin-configuration-${plugin.id}-${groupId}`);
    const scroller = target?.closest<HTMLElement>(".settings__body");
    if (!target || !scroller) return;
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    scroller.scrollTop +=
      target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
  }, [groupId, plugin.id, snapshot]);
  const confirmAction = (title: string, body: string, action: () => unknown, danger = false) =>
    confirm({
      title,
      body,
      confirmLabel: title,
      danger,
      onConfirm: async () => {
        await action();
      },
    });
  return (
    <div className="plugin-configuration__form" aria-busy={pending}>
      {error ? (
        <p role="alert" className="td-field__error">
          {error}
        </p>
      ) : null}
      {pending ? <p role="status">{t("common.loading")}</p> : null}
      {outdated ? (
        <p role="status" className="settings-hint">
          {t("configuration.outdated")}
        </p>
      ) : null}
      {snapshot && snapshot.status !== "ready" ? (
        <div className="plugin-configuration__notice" role="status">
          <p>
            {t(
              snapshot.status === "migrationRequired"
                ? "configuration.migrationRequired"
                : "configuration.incompatible",
              { stored: snapshot.storedVersion, current: snapshot.schema.version },
            )}
          </p>
          <details>
            <summary>{t("configuration.storedValues")}</summary>
            <pre>{JSON.stringify(snapshot.values, null, 2)}</pre>
          </details>
          {snapshot.status === "migrationRequired" ? (
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                confirmAction(
                  t("configuration.migrate"),
                  t("configuration.migrateBody"),
                  model.migrate,
                )
              }
            >
              {t("configuration.migrate")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {snapshot?.status === "ready"
        ? presentation?.groups.map((group) => {
            const groupFields = fields.filter((field) => field.group === group.id);
            return (
              <section
                key={group.id}
                id={`settings-plugin-configuration-${plugin.id}-${group.id}`}
                hidden={!groupFields.length || (!!groupId && group.id !== groupId)}
                className="plugin-configuration__group settings-anchor"
                aria-label={group.title}
              >
                <h4>{group.title}</h4>
                {presentation.fields
                  .filter((field) => field.group === group.id)
                  .map((field) => (
                    <div key={field.id} hidden={!groupFields.some((item) => item.id === field.id)}>
                      <ConfigurationField
                        field={field}
                        draft={draft[field.id] ?? ""}
                        disabled={pending || !visible}
                        onChange={(value) => model.change(field.id, value)}
                      />
                    </div>
                  ))}
              </section>
            );
          })
        : null}
      <div className="plugin-configuration__actions">
        <Button
          size="sm"
          variant="primary"
          disabled={
            !snapshot ||
            !dirty ||
            pending ||
            !!invalid.length ||
            snapshot.status !== "ready" ||
            !visible
          }
          onClick={() => void model.save()}
        >
          {t("common.save")}
        </Button>
        <Button
          size="sm"
          disabled={pending || !visible}
          onClick={() =>
            dirty
              ? confirmAction(
                  t("configuration.reload"),
                  t("configuration.reloadBody"),
                  model.reload,
                )
              : void model.reload()
          }
        >
          {t("configuration.reload")}
        </Button>
        <span role="status">
          {dirty ? t("configuration.unsaved") : snapshot ? t("configuration.saved") : ""}
        </span>
      </div>
      {snapshot ? (
        <ConfigurationBackupsView
          services={services}
          plugin={plugin}
          revision={snapshot.revision}
          pending={pending}
          onRestore={(id) =>
            confirmAction(t("configuration.restore"), t("configuration.restoreBody"), () =>
              model.restore(id),
            )
          }
          onDelete={(id) =>
            confirmAction(
              t("configuration.deleteBackup"),
              t("configuration.deleteBackupBody"),
              () => model.deleteBackup(id),
              true,
            )
          }
        />
      ) : null}
    </div>
  );
}
