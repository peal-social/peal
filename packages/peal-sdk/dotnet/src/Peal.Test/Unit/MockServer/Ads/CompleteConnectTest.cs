using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CompleteConnectTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "state": "state"
            }
            """;

        const string mockResponse = """
            {
              "accounts": [
                {
                  "connected": true,
                  "currency": "currency",
                  "externalId": "externalId",
                  "name": "name",
                  "spendCap": 1000000,
                  "status": "active",
                  "timeZone": "timeZone",
                  "unsupported": "timeZoneUnknown"
                },
                {
                  "connected": true,
                  "currency": "currency",
                  "externalId": "externalId",
                  "name": "name",
                  "spendCap": 1000000,
                  "status": "active",
                  "timeZone": "timeZone",
                  "unsupported": "timeZoneUnknown"
                }
              ],
              "connection": {
                "access": "working",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "grantedBy": "grantedBy",
                "id": "id",
                "maySpend": true,
                "network": "meta"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/connections/meta/callback")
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

        var response = await Client.Ads.CompleteConnectAsync(
            new AdSignInCallback
            {
                Network = AdNetwork.Meta,
                Code = null,
                Error = null,
                State = "state",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "code": "synthetic-authorization-code",
              "state": "synthetic-state"
            }
            """;

        const string mockResponse = """
            {
              "accounts": [
                {
                  "connected": false,
                  "currency": "EUR",
                  "externalId": "act_4815162342",
                  "name": "Harbour Coffee ads",
                  "spendCap": 500000,
                  "status": "active",
                  "timeZone": "Europe/Paris"
                }
              ],
              "connection": {
                "access": "working",
                "createdAt": "2026-11-04T10:09:00.000Z",
                "expiresAt": "2027-01-03T10:09:00.000Z",
                "grantedBy": "019a3f2b-6c1d-7a42-8e5f-1b2c3d4e5f60",
                "id": "019a4b10-2e3f-7c41-9a5b-6c7d8e9f0a12",
                "maySpend": true,
                "network": "meta"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/connections/meta/callback")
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

        var response = await Client.Ads.CompleteConnectAsync(
            new AdSignInCallback
            {
                Network = AdNetwork.Meta,
                Code = "synthetic-authorization-code",
                State = "synthetic-state",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
