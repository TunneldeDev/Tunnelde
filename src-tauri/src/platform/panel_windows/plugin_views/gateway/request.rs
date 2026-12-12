use super::*;

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Request {
    DescribePreviewProvider {
        target: Target,
    },
    OpenPreviewProvider {
        target: Target,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        selection_revision: u64,
        source_kind: String,
    },
    SubmitPreviewProviderAction {
        token: String,
        lease: super::super::super::ownership::Lease,
        id: String,
        attempt_id: String,
        revision: String,
        command: super::super::super::actions::PreviewCommand,
    },
    Forwarding {
        token: String,
        lease: super::super::super::ownership::Lease,
        request: super::super::super::forwarding::request::Request,
    },
    DescribeHostsProvider {
        target: Target,
    },
    OpenHostsProvider {
        target: Target,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        selection_revision: u64,
    },
    DescribePreferencesProvider {
        target: Target,
    },
    OpenPreferencesProvider {
        target: Target,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        selection_revision: u64,
    },
    DescribeTasksProvider {
        target: Target,
    },
    OpenTasksProvider {
        target: Target,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        selection_revision: u64,
    },
    SubmitTasksProviderAction {
        token: String,
        lease: super::super::super::ownership::Lease,
        key: String,
        ticket: String,
        action_id: String,
    },
    DescribeForwardingProvider {
        target: Target,
    },
    OpenForwardingProvider {
        target: Target,
        host_id: String,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        selection_revision: u64,
    },
    UnregisterAdapter {
        panel_id: String,
        runtime_id: String,
        generation: u64,
        revision: String,
    },
    RegisterAdapter {
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        #[serde(default)]
        legacy_activation: bool,
    },
    RegisterDeclarativeAdapter {
        plugin_id: String,
        runtime_id: String,
        view_id: String,
    },
    DescribeDeclarative {
        target: Target,
    },
    UnregisterDeclarativeAdapter {
        panel_id: String,
        runtime_id: String,
        generation: u64,
        revision: String,
    },
    OpenDeclarative {
        target: Target,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
    },
    RenderDeclarative {
        target: Target,
        locale: Option<String>,
    },
    RunDeclarative {
        target: Target,
        command: String,
        input: Value,
    },
    SnapshotDeclarative {
        target: Target,
    },
    ModelDeclarative {
        target: Target,
    },
    ReadDeclarativeSecret {
        target: Target,
        key: String,
    },
    WriteDeclarativeSecret {
        target: Target,
        key: String,
        value: String,
    },
    Open {
        target: Target,
        plugin_id: String,
        runtime_id: String,
        view_id: String,
        #[serde(default)]
        legacy_activation: bool,
    },
    ChatConnect {
        token: String,
        host_id: String,
    },
    ChatDialog {
        token: String,
        dialog: crate::plugins::chat_dialog::Dialog,
    },
    ListUi {},
    ReplyUi {
        id: String,
        result: Value,
        error: Option<String>,
    },
    PrepareCall {
        token: String,
    },
    Call {
        token: String,
        request_id: String,
        method: String,
        params: Value,
    },
    CancelCall {
        token: String,
        request_id: String,
    },
    Close {
        token: String,
    },
    CloseDeclarative {
        token: String,
    },
}

pub(super) struct AcceptedCall {
    pub(super) app: AppHandle,
    pub(super) id: String,
}

impl Drop for AcceptedCall {
    fn drop(&mut self) {
        native::lock(&self.app.state::<native::Registry>()).settle_native_view_call(&self.id);
        native::changed(&self.app);
    }
}

pub(super) fn current(
    app: &AppHandle,
    ownership: &Ownership,
    window: &str,
    document: &str,
    token: &str,
) -> AppResult<crate::plugins::security::Lease> {
    ownership.native_provider_current(app, window, document, token)?;
    ownership
        .native_view_owner(window, document, token, Instant::now())
        .map_err(native::invalid)
}
