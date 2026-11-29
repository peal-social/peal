using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class PostPerformanceTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "boosts": [
                {
                  "accountId": "accountId",
                  "audience": {
                    "ageMax": 65,
                    "ageMin": 65,
                    "countries": [
                      "countries",
                      "countries"
                    ]
                  },
                  "beneficiary": "beneficiary",
                  "budget": {
                    "amount": 1000000,
                    "kind": "total"
                  },
                  "channelId": "channelId",
                  "committed": 1000000,
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "currency": "currency",
                  "endsAt": "2024-01-15T09:30:00.000Z",
                  "failureReason": "accountUnusable",
                  "id": "id",
                  "networkCode": "networkCode",
                  "objective": "engagement",
                  "payer": "payer",
                  "platform": "facebook",
                  "postId": "postId",
                  "startsAt": "2024-01-15T09:30:00.000Z",
                  "state": "requested",
                  "stateAt": "2024-01-15T09:30:00.000Z",
                  "updatedAt": "2024-01-15T09:30:00.000Z"
                },
                {
                  "accountId": "accountId",
                  "audience": {
                    "ageMax": 65,
                    "ageMin": 65,
                    "countries": [
                      "countries",
                      "countries"
                    ]
                  },
                  "beneficiary": "beneficiary",
                  "budget": {
                    "amount": 1000000,
                    "kind": "total"
                  },
                  "channelId": "channelId",
                  "committed": 1000000,
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "currency": "currency",
                  "endsAt": "2024-01-15T09:30:00.000Z",
                  "failureReason": "accountUnusable",
                  "id": "id",
                  "networkCode": "networkCode",
                  "objective": "engagement",
                  "payer": "payer",
                  "platform": "facebook",
                  "postId": "postId",
                  "startsAt": "2024-01-15T09:30:00.000Z",
                  "state": "requested",
                  "stateAt": "2024-01-15T09:30:00.000Z",
                  "updatedAt": "2024-01-15T09:30:00.000Z"
                }
              ],
              "organic": [
                {
                  "channelId": "channelId",
                  "impressions": 1,
                  "likes": 1,
                  "readAt": "2024-01-15T09:30:00.000Z",
                  "replies": 1,
                  "reposts": 1
                },
                {
                  "channelId": "channelId",
                  "impressions": 1,
                  "likes": 1,
                  "readAt": "2024-01-15T09:30:00.000Z",
                  "replies": 1,
                  "reposts": 1
                }
              ],
              "paid": [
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
                  "ads": 1,
                  "totals": {
                    "clicks": 1000000,
                    "impressions": 1000000,
                    "reach": 1000000,
                    "results": 1000000,
                    "spend": 1000000
                  }
                },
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
                  "ads": 1,
                  "totals": {
                    "clicks": 1000000,
                    "impressions": 1000000,
                    "reach": 1000000,
                    "results": 1000000,
                    "spend": 1000000
                  }
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/posts/postId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.PostPerformanceAsync(
            new PostPerformanceAdsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "boosts": [
                {
                  "accountId": "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c",
                  "audience": {
                    "ageMax": 45,
                    "ageMin": 25,
                    "countries": [
                      "FR",
                      "BE"
                    ]
                  },
                  "beneficiary": "Harbour Coffee",
                  "budget": {
                    "amount": 5000,
                    "kind": "total"
                  },
                  "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                  "committed": 5000,
                  "createdAt": "2026-11-29T14:02:00.000Z",
                  "currency": "EUR",
                  "endsAt": "2026-12-06T09:00:00.000Z",
                  "id": "019a6d21-4b5c-7e60-9f1a-2b3c4d5e6f70",
                  "objective": "engagement",
                  "payer": "Harbour Coffee",
                  "platform": "facebook",
                  "postId": "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9",
                  "startsAt": "2026-11-30T09:00:00.000Z",
                  "state": "active",
                  "stateAt": "2026-11-30T09:00:12.000Z",
                  "updatedAt": "2026-11-30T09:00:12.000Z"
                }
              ],
              "organic": [
                {
                  "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                  "impressions": 5120,
                  "likes": 214,
                  "readAt": "2026-11-29T06:00:00.000Z",
                  "replies": 27,
                  "reposts": 19
                }
              ],
              "paid": [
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
                  "ads": 1,
                  "totals": {
                    "clicks": 412,
                    "impressions": 18250,
                    "reach": 9870,
                    "results": 655,
                    "spend": 4380
                  }
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/posts/postId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.PostPerformanceAsync(
            new PostPerformanceAdsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
