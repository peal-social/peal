using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListCampaignsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "account": {
                "access": "working",
                "amountSpent": 1000000,
                "capabilities": {
                  "ads": true,
                  "boosts": true,
                  "reach": true,
                  "results": true
                },
                "connectedAt": "2024-01-15T09:30:00.000Z",
                "connectionId": "connectionId",
                "currency": "currency",
                "externalId": "externalId",
                "id": "id",
                "minorUnitDigits": 1.1,
                "monthlyCeiling": 1000000,
                "name": "name",
                "network": "meta",
                "newAdsUntrackedUntil": "2024-01-15T09:30:00.000Z",
                "reachedThrough": "reachedThrough",
                "spendCap": 1000000,
                "spendingEnabled": true,
                "status": "active",
                "syncedAt": "2024-01-15T09:30:00.000Z",
                "timeZone": "timeZone",
                "unreachableSince": "2024-01-15T09:30:00.000Z"
              },
              "from": "2023-01-15",
              "rows": [
                {
                  "dailyBudget": 1000000,
                  "endsAt": "2024-01-15T09:30:00.000Z",
                  "externalId": "externalId",
                  "kind": "kind",
                  "name": "name",
                  "objective": "awareness",
                  "rawStatus": "rawStatus",
                  "startsAt": "2024-01-15T09:30:00.000Z",
                  "status": "active",
                  "syncedAt": "2024-01-15T09:30:00.000Z",
                  "totalBudget": 1000000,
                  "totals": {
                    "clicks": 1000000,
                    "impressions": 1000000,
                    "reach": 1000000,
                    "results": 1000000,
                    "spend": 1000000
                  }
                },
                {
                  "dailyBudget": 1000000,
                  "endsAt": "2024-01-15T09:30:00.000Z",
                  "externalId": "externalId",
                  "kind": "kind",
                  "name": "name",
                  "objective": "awareness",
                  "rawStatus": "rawStatus",
                  "startsAt": "2024-01-15T09:30:00.000Z",
                  "status": "active",
                  "syncedAt": "2024-01-15T09:30:00.000Z",
                  "totalBudget": 1000000,
                  "totals": {
                    "clicks": 1000000,
                    "impressions": 1000000,
                    "reach": 1000000,
                    "results": 1000000,
                    "spend": 1000000
                  }
                }
              ],
              "to": "2023-01-15"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/accounts/accountId/campaigns")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ListCampaignsAsync(
            new ListCampaignsAdsRequest { AccountId = "accountId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "account": {
                "access": "working",
                "amountSpent": 84210,
                "capabilities": {
                  "ads": true,
                  "boosts": true,
                  "reach": true,
                  "results": true
                },
                "connectedAt": "2026-11-04T10:12:00.000Z",
                "connectionId": "019a4b10-2e3f-7c41-9a5b-6c7d8e9f0a12",
                "currency": "EUR",
                "externalId": "act_4815162342",
                "id": "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c",
                "minorUnitDigits": 2,
                "monthlyCeiling": 50000,
                "name": "Harbour Coffee ads",
                "network": "meta",
                "spendCap": 500000,
                "spendingEnabled": true,
                "status": "active",
                "syncedAt": "2026-11-29T08:43:00.000Z",
                "timeZone": "Europe/Paris"
              },
              "from": "2026-10-31",
              "rows": [
                {
                  "dailyBudget": 1500,
                  "externalId": "120210000000000001",
                  "name": "Winter menu",
                  "objective": "traffic",
                  "rawStatus": "ACTIVE",
                  "startsAt": "2026-11-01T00:00:00.000Z",
                  "status": "active",
                  "syncedAt": "2026-11-29T08:43:00.000Z",
                  "totals": {
                    "clicks": 412,
                    "impressions": 18250,
                    "reach": 9870,
                    "results": 655,
                    "spend": 4380
                  }
                }
              ],
              "to": "2026-11-29"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/accounts/accountId/campaigns")
                    .WithParam("from", "2026-11-29")
                    .WithParam("to", "2026-11-29")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ListCampaignsAsync(
            new ListCampaignsAdsRequest
            {
                AccountId = "accountId",
                From = new DateOnly(2026, 11, 29),
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
