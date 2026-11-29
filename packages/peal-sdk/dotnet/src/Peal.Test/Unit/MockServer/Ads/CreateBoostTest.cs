using global::System.Globalization;
using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateBoostTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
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
              "budget": {
                "amount": 1000000,
                "kind": "total"
              },
              "channelId": "channelId",
              "currency": "currency",
              "endsAt": "2024-01-15T09:30:00.000Z",
              "postId": "postId",
              "specialAdCategory": "none"
            }
            """;

        const string mockResponse = """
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
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/boosts")
                    .WithHeader("idempotency-key", "idempotencyKey")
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

        var response = await Client.Ads.CreateBoostAsync(
            new CreateBoostAdsRequest
            {
                IdempotencyKey = "idempotencyKey",
                Body = new NewBoost
                {
                    AccountId = "accountId",
                    Audience = new BoostAudience
                    {
                        AgeMax = 65,
                        AgeMin = 65,
                        Countries = new List<string>() { "countries", "countries" },
                    },
                    Beneficiary = null,
                    Budget = new BoostBudget { Amount = 1000000, Kind = BoostBudgetKind.Total },
                    ChannelId = "channelId",
                    Currency = "currency",
                    EndsAt = DateTime.Parse(
                        "2024-01-15T09:30:00.000Z",
                        null,
                        DateTimeStyles.AdjustToUniversal
                    ),
                    Payer = null,
                    PostId = "postId",
                    SpecialAdCategory = SpecialAdCategory.None,
                    StartsAt = null,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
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
              "currency": "EUR",
              "endsAt": "2026-12-06T09:00:00.000Z",
              "payer": "Harbour Coffee",
              "postId": "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9",
              "specialAdCategory": "none",
              "startsAt": "2026-11-30T09:00:00.000Z"
            }
            """;

        const string mockResponse = """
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
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/boosts")
                    .WithHeader("idempotency-key", "idempotency-key")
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

        var response = await Client.Ads.CreateBoostAsync(
            new CreateBoostAdsRequest
            {
                IdempotencyKey = "idempotency-key",
                Body = new NewBoost
                {
                    AccountId = "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c",
                    Audience = new BoostAudience
                    {
                        AgeMax = 45,
                        AgeMin = 25,
                        Countries = new List<string>() { "FR", "BE" },
                    },
                    Beneficiary = "Harbour Coffee",
                    Budget = new BoostBudget { Amount = 5000, Kind = BoostBudgetKind.Total },
                    ChannelId = "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                    Currency = "EUR",
                    EndsAt = DateTime.Parse(
                        "2026-12-06T09:00:00.000Z",
                        null,
                        DateTimeStyles.AdjustToUniversal
                    ),
                    Payer = "Harbour Coffee",
                    PostId = "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9",
                    SpecialAdCategory = SpecialAdCategory.None,
                    StartsAt = DateTime.Parse(
                        "2026-11-30T09:00:00.000Z",
                        null,
                        DateTimeStyles.AdjustToUniversal
                    ),
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
