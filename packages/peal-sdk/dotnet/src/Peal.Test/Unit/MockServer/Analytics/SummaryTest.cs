using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Analytics;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SummaryTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "channels": [
                {
                  "impressions": 1,
                  "likes": 1,
                  "posts": 1,
                  "quotes": 1,
                  "replies": 1,
                  "reposts": 1,
                  "channelId": "channelId"
                },
                {
                  "impressions": 1,
                  "likes": 1,
                  "posts": 1,
                  "quotes": 1,
                  "replies": 1,
                  "reposts": 1,
                  "channelId": "channelId"
                }
              ],
              "days": [
                {
                  "date": "2023-01-15",
                  "likes": 1,
                  "quotes": 1,
                  "replies": 1,
                  "reposts": 1
                },
                {
                  "date": "2023-01-15",
                  "likes": 1,
                  "quotes": 1,
                  "replies": 1,
                  "reposts": 1
                }
              ],
              "from": "2023-01-15",
              "timeZone": "timeZone",
              "to": "2023-01-15",
              "topPosts": [
                {
                  "channelId": "channelId",
                  "engagement": 1,
                  "metrics": {
                    "clicks": 1,
                    "impressions": 1,
                    "likes": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "permalink": "permalink",
                  "postId": "postId",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "targetId": "targetId"
                },
                {
                  "channelId": "channelId",
                  "engagement": 1,
                  "metrics": {
                    "clicks": 1,
                    "impressions": 1,
                    "likes": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "permalink": "permalink",
                  "postId": "postId",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "targetId": "targetId"
                }
              ],
              "totals": {
                "impressions": 1,
                "likes": 1,
                "posts": 1,
                "quotes": 1,
                "replies": 1,
                "reposts": 1
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/summary")
                    .WithParam("from", "2023-01-15")
                    .WithParam("timeZone", "timeZone")
                    .WithParam("to", "2023-01-15")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.SummaryAsync(
            new SummaryAnalyticsRequest
            {
                From = new DateOnly(2023, 1, 15),
                TimeZone = "timeZone",
                To = new DateOnly(2023, 1, 15),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "channels": [
                {
                  "impressions": 24800,
                  "likes": 902,
                  "posts": 18,
                  "quotes": 14,
                  "replies": 141,
                  "reposts": 127,
                  "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d"
                }
              ],
              "days": [
                {
                  "date": "2026-11-28",
                  "likes": 41,
                  "quotes": 1,
                  "replies": 6,
                  "reposts": 5
                },
                {
                  "date": "2026-11-29",
                  "likes": 37,
                  "quotes": 0,
                  "replies": 4,
                  "reposts": 3
                }
              ],
              "from": "2026-11-28",
              "timeZone": "Europe/Paris",
              "to": "2026-11-29",
              "topPosts": [
                {
                  "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                  "engagement": 260,
                  "metrics": {
                    "clicks": 38,
                    "impressions": 5120,
                    "likes": 214,
                    "reach": 3960,
                    "replies": 27,
                    "reposts": 19,
                    "saves": 11
                  },
                  "permalink": "https://example.com/harbourcoffee/posts/1029",
                  "postId": "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9",
                  "publishedAt": "2026-11-12T08:30:00.000Z",
                  "targetId": "019a5c34-9fa0-7b21-83d4-e5f6a7b8c9d0"
                }
              ],
              "totals": {
                "impressions": 24800,
                "likes": 902,
                "posts": 18,
                "quotes": 14,
                "replies": 141,
                "reposts": 127
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/summary")
                    .WithParam("from", "2026-11-29")
                    .WithParam("timeZone", "timeZone")
                    .WithParam("to", "2026-11-29")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.SummaryAsync(
            new SummaryAnalyticsRequest
            {
                From = new DateOnly(2026, 11, 29),
                TimeZone = "timeZone",
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
