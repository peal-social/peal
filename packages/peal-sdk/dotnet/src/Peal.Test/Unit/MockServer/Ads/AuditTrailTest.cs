using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class AuditTrailTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "entries": [
                {
                  "accountId": "accountId",
                  "action": "accountConnected",
                  "amounts": {
                    "amounts": 1000000
                  },
                  "at": "2024-01-15T09:30:00.000Z",
                  "boostId": "boostId",
                  "by": {
                    "id": "id",
                    "kind": "user",
                    "viaClient": "viaClient"
                  },
                  "currency": "currency",
                  "id": "id"
                },
                {
                  "accountId": "accountId",
                  "action": "accountConnected",
                  "amounts": {
                    "amounts": 1000000
                  },
                  "at": "2024-01-15T09:30:00.000Z",
                  "boostId": "boostId",
                  "by": {
                    "id": "id",
                    "kind": "user",
                    "viaClient": "viaClient"
                  },
                  "currency": "currency",
                  "id": "id"
                }
              ],
              "nextCursor": "nextCursor"
            }
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/ads/audit").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.AuditTrailAsync(new AuditTrailAdsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "entries": [
                {
                  "accountId": "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c",
                  "action": "boostRequested",
                  "amounts": {
                    "budget": 5000,
                    "committed": 5000
                  },
                  "at": "2026-11-29T14:02:00.000Z",
                  "boostId": "019a6d21-4b5c-7e60-9f1a-2b3c4d5e6f70",
                  "by": {
                    "id": "019a3f2b-6c1d-7a42-8e5f-1b2c3d4e5f60",
                    "kind": "user"
                  },
                  "currency": "EUR",
                  "id": "019a6d22-5c6d-7f71-8a2b-3c4d5e6f7a81"
                },
                {
                  "accountId": "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c",
                  "action": "ceilingChanged",
                  "amounts": {
                    "ceiling": 50000,
                    "previousCeiling": 30000
                  },
                  "at": "2026-11-20T16:45:00.000Z",
                  "by": {
                    "id": "019a3f2b-6c1d-7a42-8e5f-1b2c3d4e5f60",
                    "kind": "user"
                  },
                  "currency": "EUR",
                  "id": "019a4b13-8e9f-7021-9c3d-4e5f6a7b8c9d"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/ads/audit").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.AuditTrailAsync(new AuditTrailAdsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }
}
