use crate::api::*;
use crate::{ApiError, ClientConfig, HttpClient, QueryBuilder, RequestOptions};
use reqwest::Method;

pub struct AdsClient {
    pub http_client: HttpClient,
}

impl AdsClient {
    pub fn new(config: ClientConfig) -> Result<Self, ApiError> {
        Ok(Self {
            http_client: HttpClient::new(config.clone())?,
        })
    }

    /// Says what this server offers of ads (`off`, `read` or `spend`) and on which networks. Needs ads:read.
    ///
    /// # Arguments
    ///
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
    ///     client.ads.status(None).await;
    /// }
    /// ```
    pub async fn status(&self, options: Option<RequestOptions>) -> Result<AdsStatus, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(Method::GET, "api/v1/ads", None, None, options)
            .await
    }

    /// Lists the workspace's sign-ins to ad networks, oldest first: who signed in, whether the network still takes the sign-in, and whether it may run ads. Never a token. Needs ads:read.
    ///
    /// # Arguments
    ///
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
    ///     client.ads.list_connections(None).await;
    /// }
    /// ```
    pub async fn list_connections(
        &self,
        options: Option<RequestOptions>,
    ) -> Result<Vec<AdConnection>, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(Method::GET, "api/v1/ads/connections", None, None, options)
            .await
    }

    /// Starts a sign-in to an ad network and answers the page to send the member's browser to. The sign-in asks for reading only on a server that offers no spending. Only a person does this, signed in to Peal in their own session, who manages ad accounts (ads:manage): never an API key, an application or staff acting as them.
    ///
    /// # Arguments
    ///
    /// * `network` - The ad network to sign in to.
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
    ///     client.ads.connect(&AdNetwork::Meta, None).await;
    /// }
    /// ```
    pub async fn connect(
        &self,
        network: &AdNetwork,
        options: Option<RequestOptions>,
    ) -> Result<AdSignIn, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                &format!("api/v1/ads/connections/{}", network),
                None,
                None,
                options,
            )
            .await
    }

    /// Completes a sign-in with what the network's page sent back, and answers the ad accounts it reaches. Nothing is connected yet: `connectAccounts` connects those chosen. A sign-in is completed once, within 15 minutes, by who started it. Needs ads:manage, in person.
    ///
    /// # Arguments
    ///
    /// * `network` - The ad network to sign in to.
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
    ///         .ads
    ///         .complete_connect(
    ///             &AdNetwork::Meta,
    ///             &AdSignInCallback {
    ///                 code: Some("synthetic-authorization-code".to_string()),
    ///                 state: "synthetic-state".to_string(),
    ///                 error: None,
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn complete_connect(
        &self,
        network: &AdNetwork,
        request: &AdSignInCallback,
        options: Option<RequestOptions>,
    ) -> Result<AdSignInResult, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                &format!("api/v1/ads/connections/{}/callback", network),
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Lists the ad accounts a sign-in reaches now, as the network gives them: currency, time zone, status and spend cap, and whether the workspace already connects each. Only who signed in reads it (ads:manage, in person).
    ///
    /// # Arguments
    ///
    /// * `connection_id` - The sign-in's id, as `listConnections` answers it.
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
    ///         .ads
    ///         .reachable_accounts(&"connectionId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn reachable_accounts(
        &self,
        connection_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<Vec<ReachableAdAccount>, ApiError> {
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
                &format!("api/v1/ads/connections/{}/accounts", connection_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Connects some of the ad accounts a sign-in reaches, 25 at most, by the ids the network gives them. The network is asked again which accounts the sign-in reaches: one it does not reach is `AdAccountNotFound`, and nothing is connected. An account connected before stays as it is. Spending is off on every new account until an owner turns it on. Only who signed in does this (ads:manage, in person).
    ///
    /// # Arguments
    ///
    /// * `connection_id` - The sign-in's id, as `listConnections` answers it.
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
    ///         .ads
    ///         .connect_accounts(
    ///             &"connectionId".to_string(),
    ///             &AdAccountsToConnect {
    ///                 external_ids: vec!["act_4815162342".to_string()],
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn connect_accounts(
        &self,
        connection_id: &str,
        request: &AdAccountsToConnect,
        options: Option<RequestOptions>,
    ) -> Result<Vec<AdAccount>, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                &format!("api/v1/ads/connections/{}/accounts", connection_id),
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Removes a sign-in, its token, the ad accounts it connects and what was read of them; their boosts' records stay with the workspace, and what they committed still counts once the same account is connected again. Refused while one of their boosts runs, may run, is paused or is being made (`AdAccountBusy`): stop them first. What runs at the network that Peal did not make is left as it is. Needs ads:manage.
    ///
    /// # Arguments
    ///
    /// * `connection_id` - The sign-in's id, as `listConnections` answers it.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// Empty response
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
    ///         .ads
    ///         .disconnect(&"connectionId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn disconnect(
        &self,
        connection_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<(), ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::DELETE,
                &format!("api/v1/ads/connections/{}", connection_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Lists the workspace's connected ad accounts, oldest first, with whether each may spend through Peal and its monthly ceiling. Needs ads:read.
    ///
    /// # Arguments
    ///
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
    ///     client.ads.list_accounts(None).await;
    /// }
    /// ```
    pub async fn list_accounts(
        &self,
        options: Option<RequestOptions>,
    ) -> Result<Vec<AdAccount>, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(Method::GET, "api/v1/ads/accounts", None, None, options)
            .await
    }

    /// Shows an ad account with what its boosts made through Peal commit in the current calendar month of its time zone. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `account_id` - The ad account's id in Peal, as `listAccounts` answers it.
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
    ///     client.ads.get_account(&"accountId".to_string(), None).await;
    /// }
    /// ```
    pub async fn get_account(
        &self,
        account_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<AdSpending, ApiError> {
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
                &format!("api/v1/ads/accounts/{}", account_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Disconnects an ad account: what was read of it goes with it, and its boosts' records stay with the workspace, so what they committed still counts against the ceiling once the same account is connected again. Refused while one of its boosts runs, may run, is paused or is being made (`AdAccountBusy`), as a paused campaign may run again. Needs ads:manage.
    ///
    /// # Arguments
    ///
    /// * `account_id` - The ad account's id in Peal, as `listAccounts` answers it.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// Empty response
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
    ///         .ads
    ///         .remove_account(&"accountId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn remove_account(
        &self,
        account_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<(), ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::DELETE,
                &format!("api/v1/ads/accounts/{}", account_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Decides whether an ad account may spend through Peal, and how much: `enabled` with a `monthlyCeiling` in the account's currency, the most its boosts may commit in one calendar month of its time zone. A ceiling may always be lowered, under running boosts too: they run on, and nothing new starts or resumes until there is room. Turning spending off is refused while a boost runs or may run (`AdAccountBusy`). Turning it on is refused (`AdSpendingUnavailable`) on a server that offers no spending, and on an account whose `capabilities.boosts` is false (Google Ads, which Peal only reads). Only an owner does this, signed in to Peal in their own session (ads:authorize): never an admin, an API key, an application or staff acting as an owner. Peal never turns spending on or raises a ceiling on its own.
    ///
    /// # Arguments
    ///
    /// * `account_id` - The ad account's id in Peal, as `listAccounts` answers it.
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
    ///         .ads
    ///         .set_spending(
    ///             &"accountId".to_string(),
    ///             &AdSpendingDecision {
    ///                 enabled: true,
    ///                 monthly_ceiling: Some(AdMoney {
    ///                     amount: 50000,
    ///                     currency: "EUR".to_string(),
    ///                     ..Default::default()
    ///                 }),
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn set_spending(
        &self,
        account_id: &str,
        request: &AdSpendingDecision,
        options: Option<RequestOptions>,
    ) -> Result<AdSpending, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::PUT,
                &format!("api/v1/ads/accounts/{}/spending", account_id),
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Lists an ad account's campaigns as last read from its network (every hour on Meta, every six hours on Google Ads), those made outside Peal included, with what they did over the days `from` to `to` of the account's calendar, both included and at most 366 days: the last 30 when left out: their ads' days, or their own on Google Ads, whose `reach` reads 0 and `results` null. A thousand at most. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `account_id` - The ad account's id in Peal, as `listAccounts` answers it.
    /// * `from` - The first day, YYYY-MM-DD on the account's calendar. With `to`, at most 366 days, both included; the last 30 days when left out.
    /// * `to` - The last day, YYYY-MM-DD on the account's calendar, included.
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
    ///         .ads
    ///         .list_campaigns(
    ///             &"accountId".to_string(),
    ///             &ListCampaignsQueryRequest {
    ///                 from: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 to: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn list_campaigns(
        &self,
        account_id: &str,
        request: &ListCampaignsQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<AdCampaignReport, ApiError> {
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
                &format!("api/v1/ads/accounts/{}/campaigns", account_id),
                None,
                QueryBuilder::new()
                    .serialize("from", request.from.clone())
                    .serialize("to", request.to.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Lists an ad account's ads as last read, those of one campaign with `campaignId` (the network's id), each with the workspace's own post it promotes when it is one, and what it did over the days `from` to `to` of the account's calendar, both included and at most 366 days: the last 30 when left out. A thousand at most. An account whose `capabilities.ads` is false (Google Ads, read by campaign) answers none. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `account_id` - The ad account's id in Peal, as `listAccounts` answers it.
    /// * `from` - The first day, YYYY-MM-DD on the account's calendar. With `to`, at most 366 days, both included; the last 30 days when left out.
    /// * `to` - The last day, YYYY-MM-DD on the account's calendar, included.
    /// * `campaign_id` - Only the ads of this campaign: its id at the network, as `listCampaigns` answers it (`externalId`).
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
    ///         .ads
    ///         .list_ads(
    ///             &"accountId".to_string(),
    ///             &ListAdsQueryRequest {
    ///                 from: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 to: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn list_ads(
        &self,
        account_id: &str,
        request: &ListAdsQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<AdReport, ApiError> {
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
                &format!("api/v1/ads/accounts/{}/ads", account_id),
                None,
                QueryBuilder::new()
                    .serialize("from", request.from.clone())
                    .serialize("to", request.to.clone())
                    .string("campaignId", request.campaign_id.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Sums what an ad account's ads, or its campaigns on Google Ads, did each day: spend, impressions, reach, clicks and results, over the days `from` to `to` of the account's calendar, both included and at most 366 days: the last 30 when left out. A day is kept 396 days. Where `capabilities.reach` or `capabilities.results` is false, `reach` reads 0 and `results` null. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `account_id` - The ad account's id in Peal, as `listAccounts` answers it.
    /// * `from` - The first day, YYYY-MM-DD on the account's calendar. With `to`, at most 366 days, both included; the last 30 days when left out.
    /// * `to` - The last day, YYYY-MM-DD on the account's calendar, included.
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
    ///         .ads
    ///         .list_insights(
    ///             &"accountId".to_string(),
    ///             &ListInsightsQueryRequest {
    ///                 from: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 to: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn list_insights(
        &self,
        account_id: &str,
        request: &ListInsightsQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<AdInsightReport, ApiError> {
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
                &format!("api/v1/ads/accounts/{}/insights", account_id),
                None,
                QueryBuilder::new()
                    .serialize("from", request.from.clone())
                    .serialize("to", request.to.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Shows a published post's organic counts on each channel beside what the ads that promote it did, by ad account, and its boosts. Paid numbers are part of what a platform counts on the post: the two are shown side by side, never summed. The organic side is empty for someone who may not read analytics. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `post_id` - The published post's id.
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
    ///         .ads
    ///         .post_performance(&"postId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn post_performance(
        &self,
        post_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<PostAdPerformance, ApiError> {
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
                &format!("api/v1/ads/posts/{}", post_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Checks a boost as `createBoost` would, and says what it would commit and the room it has, without reserving or sending anything: show it before the last step. A total budget commits its amount; a daily budget commits, for each calendar week of the account's zone (Sunday to Saturday) the run touches, its amount and 75% more for each day of the run in that week, which the network may spend on any day, and never more than 7 times its amount, the most the network spends in a week. Needs ads:spend.
    ///
    /// # Arguments
    ///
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
    ///         .ads
    ///         .quote_boost(
    ///             &NewBoost {
    ///                 account_id: "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c".to_string(),
    ///                 audience: BoostAudience {
    ///                     age_max: 45,
    ///                     age_min: 25,
    ///                     countries: vec!["FR".to_string(), "BE".to_string()],
    ///                     ..Default::default()
    ///                 },
    ///                 beneficiary: Some("Harbour Coffee".to_string()),
    ///                 budget: BoostBudget {
    ///                     amount: 5000,
    ///                     kind: BoostBudgetKind::Total,
    ///                 },
    ///                 channel_id: "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d".to_string(),
    ///                 currency: "EUR".to_string(),
    ///                 ends_at: DateTime::parse_from_rfc3339("2026-12-06T09:00:00Z").unwrap(),
    ///                 payer: Some("Harbour Coffee".to_string()),
    ///                 post_id: "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9".to_string(),
    ///                 special_ad_category: SpecialAdCategory::None,
    ///                 starts_at: Some(DateTime::parse_from_rfc3339("2026-11-30T09:00:00Z").unwrap()),
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn quote_boost(
        &self,
        request: &NewBoost,
        options: Option<RequestOptions>,
    ) -> Result<BoostQuote, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                "api/v1/ads/boosts/quote",
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Lists the workspace's boosts, newest first, 50 a page, those of one post with `postId`. Pass the page's `nextCursor` as `cursor` for the next one. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `cursor` - The `nextCursor` of the page before, for the next page.
    /// * `post_id` - Only the boosts of this post: its id.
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
    ///         .ads
    ///         .list_boosts(
    ///             &ListBoostsQueryRequest {
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn list_boosts(
        &self,
        request: &ListBoostsQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<BoostPage, ApiError> {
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
                "api/v1/ads/boosts",
                None,
                QueryBuilder::new()
                    .string("cursor", request.cursor.clone())
                    .string("postId", request.post_id.clone())
                    .build(),
                options,
            )
            .await
    }

    /// **Spends money.** Boosts a post the workspace published on a Facebook Page, or on an Instagram account connected through its Page, as an ad on Meta: it spends up to the budget, from the ad account's payment method, until `endsAt`. The `Idempotency-Key` header is required: the same key with the same request answers the boost it made, and never makes another. The boost is accepted as `requested`, its budget counted against the ceiling, and made in the background, paused, then run; read it to see how that ended. It is refused, with nothing reserved or sent, when the server offers no spending, no owner allowed the account to spend, the account or its sign-in cannot run ads (as on an account whose `capabilities.boosts` is false, Google Ads: `AdAccountUnusable`), the post cannot be boosted, the boost breaks Peal's rules (an end date within 90 days is required), or the monthly ceiling or the account's own spend cap has no room. On a server that bills, it is refused the same way while the billing account, without a payment method, used the managed ads its month includes (UsageAllowanceReached `paymentMethodRequired`); running boosts are never touched. Needs ads:spend; never staff acting as a member.
    ///
    /// # Arguments
    ///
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
    ///         .ads
    ///         .create_boost(
    ///             &NewBoost {
    ///                 account_id: "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c".to_string(),
    ///                 audience: BoostAudience {
    ///                     age_max: 45,
    ///                     age_min: 25,
    ///                     countries: vec!["FR".to_string(), "BE".to_string()],
    ///                     ..Default::default()
    ///                 },
    ///                 beneficiary: Some("Harbour Coffee".to_string()),
    ///                 budget: BoostBudget {
    ///                     amount: 5000,
    ///                     kind: BoostBudgetKind::Total,
    ///                 },
    ///                 channel_id: "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d".to_string(),
    ///                 currency: "EUR".to_string(),
    ///                 ends_at: DateTime::parse_from_rfc3339("2026-12-06T09:00:00Z").unwrap(),
    ///                 payer: Some("Harbour Coffee".to_string()),
    ///                 post_id: "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9".to_string(),
    ///                 special_ad_category: SpecialAdCategory::None,
    ///                 starts_at: Some(DateTime::parse_from_rfc3339("2026-11-30T09:00:00Z").unwrap()),
    ///             },
    ///             Some(RequestOptions::new().additional_header("idempotency-key", "idempotency-key")),
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn create_boost(
        &self,
        request: &NewBoost,
        options: Option<RequestOptions>,
    ) -> Result<Boost, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                "api/v1/ads/boosts",
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Shows a boost and the journal of the requests Peal sent the network for it, each with how it ended. Needs ads:read.
    ///
    /// # Arguments
    ///
    /// * `boost_id` - The boost's id, as `listBoosts` answers it.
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
    ///     client.ads.get_boost(&"boostId".to_string(), None).await;
    /// }
    /// ```
    pub async fn get_boost(
        &self,
        boost_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<BoostDetail, ApiError> {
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
                &format!("api/v1/ads/boosts/{}", boost_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Pauses a boost that runs or may run: its campaign is told to pause, and the boost is `paused` once the network confirms. Asked twice, it is done once. Its budget stays counted against the ceiling. Needs ads:spend or ads:manage.
    ///
    /// # Arguments
    ///
    /// * `boost_id` - The boost's id, as `listBoosts` answers it.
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
    ///     client.ads.pause_boost(&"boostId".to_string(), None).await;
    /// }
    /// ```
    pub async fn pause_boost(
        &self,
        boost_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<Boost, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                &format!("api/v1/ads/boosts/{}/pause", boost_id),
                None,
                None,
                options,
            )
            .await
    }

    /// **Spends money.** Runs a paused boost again, until its end. Resuming spends, so it is checked as a new boost is: spending still allowed, the account usable, and the ceiling, as it now is, not passed by what the account's boosts commit. Needs ads:spend.
    ///
    /// # Arguments
    ///
    /// * `boost_id` - The boost's id, as `listBoosts` answers it.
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
    ///     client.ads.resume_boost(&"boostId".to_string(), None).await;
    /// }
    /// ```
    pub async fn resume_boost(
        &self,
        boost_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<Boost, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                &format!("api/v1/ads/boosts/{}/resume", boost_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Stops a boost for good: its campaign is told to pause, and the boost is `stopped` once the network confirms; one not yet made is never made. Asked twice, it is done once. A stopped boost does not run again. What it committed is counted down to what it can have cost: nothing if it never ran, the days it ran for a daily budget, its whole budget for a total one. Needs ads:spend or ads:manage.
    ///
    /// # Arguments
    ///
    /// * `boost_id` - The boost's id, as `listBoosts` answers it.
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
    ///     client.ads.stop_boost(&"boostId".to_string(), None).await;
    /// }
    /// ```
    pub async fn stop_boost(
        &self,
        boost_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<Boost, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                &format!("api/v1/ads/boosts/{}/stop", boost_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Lists the ads audit trail, newest first, 100 a page: every decision about spending and every change to a boost, with who made it and the amounts. Kept 13 months. Answers to owners alone (ads:authorize).
    ///
    /// # Arguments
    ///
    /// * `cursor` - The `nextCursor` of the page before, for the next page.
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
    ///         .ads
    ///         .audit_trail(
    ///             &AuditTrailQueryRequest {
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn audit_trail(
        &self,
        request: &AuditTrailQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<AdAuditPage, ApiError> {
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
                "api/v1/ads/audit",
                None,
                QueryBuilder::new()
                    .string("cursor", request.cursor.clone())
                    .build(),
                options,
            )
            .await
    }
}
