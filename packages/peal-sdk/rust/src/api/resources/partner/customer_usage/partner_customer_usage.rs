use crate::api::*;
use crate::{ApiError, ClientConfig, HttpClient, QueryBuilder, RequestOptions};
use reqwest::Method;

pub struct CustomerUsageClient {
    pub http_client: HttpClient,
}

impl CustomerUsageClient {
    pub fn new(config: ClientConfig) -> Result<Self, ApiError> {
        Ok(Self {
            http_client: HttpClient::new(config.clone())?,
        })
    }

    /// Answers what the partner account uses across the workspaces it holds, from `from` to `to` (UTC days, both included, at most 92; by default the 30 days that end today), and per workspace. `current` is what it holds now: the workspaces it owns and the channels connected across them and its home workspace, which its plan's channel limit counts. Each day gives the workspaces it owned and the channels connected across them as the daily count found them at 23:41 UTC (null for a day without a count), and the posts that went out in the workspaces that still exist. `workspaces` is a page of its workspaces with each one's external id, the channels it connected itself now, and over the period its channel-days, posts by platform, requests to the writing assistant, latest media storage and, for each calendar month the period touches, posts on platforms that bill the server per post: newest first, 50 a page unless `limit` (at most 100) says otherwise, in the order and with the cursor of the list of the partner's workspaces (pass `next` as `before`; anything else is refused, 400); the home workspace comes first, on the first page only, one more than asked. `current`, `days` and `totals`, which cover the whole account, come with the first page only, and are null on the pages after it, which read their own workspaces alone. A workspace offboarded during the period is no longer listed, and its posts leave the sums, as its counts were erased with it; the daily `workspaces` and `channels` still count it for the days it existed. Kept 400 days. Counts only: nothing here is priced or limits anything. On a server that does not bill, `plan` and `allowances` are null. Needs the scope workspaces:read. Takes a partner key (`Authorization: Bearer peal_partner_…`): any other credential answers 403.
    ///
    /// # Arguments
    ///
    /// * `before` - The `next` of the page before, as it was answered, for the next page. The first page when left out.
    /// * `from` - The first day of the period, in UTC. Left out with `to`, the period is the 30 days that end today.
    /// * `limit` - How many workspaces to answer, from 1 to 100. 50 when left out.
    /// * `to` - The last day of the period, in UTC. The period holds 92 days at most, both ends included.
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
    ///         .partner
    ///         .customer_usage
    ///         .get(
    ///             &PartnerCustomerUsageGetQueryRequest {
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
    pub async fn get(
        &self,
        request: &PartnerCustomerUsageGetQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<PartnerUsageReport, ApiError> {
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
                "api/v1/partner/customer-usage",
                None,
                QueryBuilder::new()
                    .string("before", request.before.clone())
                    .serialize("from", request.from.clone())
                    .string("limit", request.limit.clone())
                    .serialize("to", request.to.clone())
                    .build(),
                options,
            )
            .await
    }
}
