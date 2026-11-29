using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListBoostsTest : BaseMockServerTest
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
              "nextCursor": "nextCursor"
            }
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/ads/boosts").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ListBoostsAsync(new ListBoostsAdsRequest());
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
              ]
            }
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/ads/boosts").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ListBoostsAsync(new ListBoostsAdsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }
}
