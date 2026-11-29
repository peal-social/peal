use crate::api::*;
use crate::{ApiError, ClientConfig, HttpClient, QueryBuilder, RequestOptions};
use reqwest::Method;

pub struct ActivityClient {
    pub http_client: HttpClient,
}

impl ActivityClient {
    pub fn new(config: ClientConfig) -> Result<Self, ApiError> {
        Ok(Self {
            http_client: HttpClient::new(config.clone())?,
        })
    }

    /// Lists the requests that asked to change something in the workspace, newest first, 30 a page unless `limit` (at most 100) says otherwise: who asked (a member or an API key), how they authenticated, the key or the application it came through, the operation, the ids its path named, the status answered and, when it was refused or failed, the error's code. What the web app's settings change through the sign-in service's routes (roles, members, invitations, the subscription) is kept as `auth:` and the route's path. Requests that only read are not kept, and neither is anything a request or its answer carried. `operation` keeps one operation (`posts.schedule`), `actor` what one member (a user id) or one API key (its id) asked for. Pass the page's `nextCursor` as `cursor` for the next one. An event is kept 90 days. Needs activity:read, which owners hold.
    ///
    /// # Arguments
    ///
    /// * `actor` - Only what one member (their user id) or one API key (its id) asked for.
    /// * `cursor` - The `nextCursor` of the page before, for the next page. The first page when left out.
    /// * `limit` - How many events to answer, from 1 to 100. 30 when left out.
    /// * `operation` - Only the events of this operation, as `operation` names it (`posts.schedule`).
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .workspace
    ///         .activity
    ///         .list(
    ///             &WorkspaceActivityListQueryRequest {
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn list(
        &self,
        request: &WorkspaceActivityListQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<ActivityPage, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::GET,
                "api/v1/workspace/activity",
                None,
                QueryBuilder::new()
                    .string("actor", request.actor.clone())
                    .string("cursor", request.cursor.clone())
                    .string("limit", request.limit.clone())
                    .string("operation", request.operation.clone())
                    .build(),
                options,
            )
            .await
    }
}
