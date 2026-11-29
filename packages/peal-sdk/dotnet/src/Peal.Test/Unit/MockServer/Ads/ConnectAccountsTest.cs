using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ConnectAccountsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "externalIds": [
                "externalIds",
                "externalIds"
              ]
            }
            """;

        const string mockResponse = """
            [
              {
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
              {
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
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/connections/connectionId/accounts")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ConnectAccountsAsync(
            new AdAccountsToConnect
            {
                ConnectionId = "connectionId",
                ExternalIds = new List<string>() { "externalIds", "externalIds" },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "externalIds": [
                "act_4815162342"
              ]
            }
            """;

        const string mockResponse = """
            [
              {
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
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/connections/connectionId/accounts")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ConnectAccountsAsync(
            new AdAccountsToConnect
            {
                ConnectionId = "connectionId",
                ExternalIds = new List<string>() { "act_4815162342" },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
