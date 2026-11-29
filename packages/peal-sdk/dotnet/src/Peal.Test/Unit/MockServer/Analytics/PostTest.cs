using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Analytics;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class PostTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "postId": "postId",
              "targets": [
                {
                  "channelId": "channelId",
                  "collecting": true,
                  "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                  "latest": {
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
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "snapshots": [
                    {
                      "collectedAt": "2024-01-15T09:30:00.000Z",
                      "metrics": {
                        "clicks": 1,
                        "impressions": 1,
                        "likes": 1,
                        "quotes": 1,
                        "reach": 1,
                        "replies": 1,
                        "reposts": 1,
                        "saves": 1
                      }
                    },
                    {
                      "collectedAt": "2024-01-15T09:30:00.000Z",
                      "metrics": {
                        "clicks": 1,
                        "impressions": 1,
                        "likes": 1,
                        "quotes": 1,
                        "reach": 1,
                        "replies": 1,
                        "reposts": 1,
                        "saves": 1
                      }
                    }
                  ],
                  "targetId": "targetId"
                },
                {
                  "channelId": "channelId",
                  "collecting": true,
                  "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                  "latest": {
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
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "snapshots": [
                    {
                      "collectedAt": "2024-01-15T09:30:00.000Z",
                      "metrics": {
                        "clicks": 1,
                        "impressions": 1,
                        "likes": 1,
                        "quotes": 1,
                        "reach": 1,
                        "replies": 1,
                        "reposts": 1,
                        "saves": 1
                      }
                    },
                    {
                      "collectedAt": "2024-01-15T09:30:00.000Z",
                      "metrics": {
                        "clicks": 1,
                        "impressions": 1,
                        "likes": 1,
                        "quotes": 1,
                        "reach": 1,
                        "replies": 1,
                        "reposts": 1,
                        "saves": 1
                      }
                    }
                  ],
                  "targetId": "targetId"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/posts/postId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.PostAsync(
            new PostAnalyticsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "postId": "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9",
              "targets": [
                {
                  "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                  "collecting": true,
                  "lastCollectedAt": "2026-11-29T06:00:00.000Z",
                  "latest": {
                    "clicks": 38,
                    "impressions": 5120,
                    "likes": 214,
                    "reach": 3960,
                    "replies": 27,
                    "reposts": 19,
                    "saves": 11
                  },
                  "permalink": "https://example.com/harbourcoffee/posts/1029",
                  "publishedAt": "2026-11-12T08:30:00.000Z",
                  "snapshots": [
                    {
                      "collectedAt": "2026-11-12T09:30:00.000Z",
                      "metrics": {
                        "clicks": 4,
                        "impressions": 610,
                        "likes": 31,
                        "reach": 520,
                        "replies": 3,
                        "reposts": 2,
                        "saves": 1
                      }
                    },
                    {
                      "collectedAt": "2026-11-29T06:00:00.000Z",
                      "metrics": {
                        "clicks": 38,
                        "impressions": 5120,
                        "likes": 214,
                        "reach": 3960,
                        "replies": 27,
                        "reposts": 19,
                        "saves": 11
                      }
                    }
                  ],
                  "targetId": "019a5c34-9fa0-7b21-83d4-e5f6a7b8c9d0"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/posts/postId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.PostAsync(
            new PostAnalyticsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
