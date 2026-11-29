using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Analytics;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class DashboardTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "followers": {
                "current": 1,
                "gained": 1
              },
              "previousFollowers": {
                "current": 1,
                "gained": 1
              },
              "previousKept": true,
              "previousTotals": {
                "clicks": 1,
                "engagement": 1,
                "impressions": 1,
                "likes": 1,
                "posts": 1,
                "quotes": 1,
                "reach": 1,
                "replies": 1,
                "reposts": 1,
                "saves": 1
              },
              "totals": {
                "clicks": 1,
                "engagement": 1,
                "impressions": 1,
                "likes": 1,
                "posts": 1,
                "quotes": 1,
                "reach": 1,
                "replies": 1,
                "reposts": 1,
                "saves": 1
              },
              "channels": [
                {
                  "followers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousFollowers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousKept": true,
                  "previousTotals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "totals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "channelId": "channelId",
                  "platform": "x"
                },
                {
                  "followers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousFollowers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousKept": true,
                  "previousTotals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "totals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "channelId": "channelId",
                  "platform": "x"
                }
              ],
              "days": [
                {
                  "date": "2023-01-15",
                  "followers": 1,
                  "likes": 1,
                  "quotes": 1,
                  "reach": 1,
                  "replies": 1,
                  "reposts": 1,
                  "views": 1
                },
                {
                  "date": "2023-01-15",
                  "followers": 1,
                  "likes": 1,
                  "quotes": 1,
                  "reach": 1,
                  "replies": 1,
                  "reposts": 1,
                  "views": 1
                }
              ],
              "from": "2023-01-15",
              "platforms": [
                {
                  "followers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousFollowers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousKept": true,
                  "previousTotals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "totals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "platform": "x"
                },
                {
                  "followers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousFollowers": {
                    "current": 1,
                    "gained": 1
                  },
                  "previousKept": true,
                  "previousTotals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "totals": {
                    "clicks": 1,
                    "engagement": 1,
                    "impressions": 1,
                    "likes": 1,
                    "posts": 1,
                    "quotes": 1,
                    "reach": 1,
                    "replies": 1,
                    "reposts": 1,
                    "saves": 1
                  },
                  "platform": "x"
                }
              ],
              "previous": {
                "from": "2023-01-15",
                "to": "2023-01-15"
              },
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
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/dashboard")
                    .WithParam("timeZone", "timeZone")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.DashboardAsync(
            new DashboardAnalyticsRequest { TimeZone = "timeZone" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "followers": {
                "current": 4812,
                "gained": 236
              },
              "previousFollowers": {
                "current": 4576,
                "gained": 198
              },
              "previousKept": true,
              "previousTotals": {
                "clicks": 71,
                "engagement": 958,
                "impressions": 20150,
                "likes": 731,
                "posts": 15,
                "quotes": 9,
                "reach": 14020,
                "replies": 118,
                "reposts": 100,
                "saves": 25
              },
              "totals": {
                "clicks": 96,
                "engagement": 1184,
                "impressions": 24800,
                "likes": 902,
                "posts": 18,
                "quotes": 14,
                "reach": 17300,
                "replies": 141,
                "reposts": 127,
                "saves": 33
              },
              "channels": [
                {
                  "followers": {
                    "current": 4812,
                    "gained": 236
                  },
                  "previousFollowers": {
                    "current": 4576,
                    "gained": 198
                  },
                  "previousKept": true,
                  "previousTotals": {
                    "clicks": 71,
                    "engagement": 958,
                    "impressions": 20150,
                    "likes": 731,
                    "posts": 15,
                    "quotes": 9,
                    "reach": 14020,
                    "replies": 118,
                    "reposts": 100,
                    "saves": 25
                  },
                  "totals": {
                    "clicks": 96,
                    "engagement": 1184,
                    "impressions": 24800,
                    "likes": 902,
                    "posts": 18,
                    "quotes": 14,
                    "reach": 17300,
                    "replies": 141,
                    "reposts": 127,
                    "saves": 33
                  },
                  "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                  "platform": "instagram"
                }
              ],
              "days": [
                {
                  "date": "2026-11-28",
                  "followers": 4801,
                  "likes": 41,
                  "quotes": 1,
                  "reach": 1220,
                  "replies": 6,
                  "reposts": 5,
                  "views": 1870
                },
                {
                  "date": "2026-11-29",
                  "followers": 4812,
                  "likes": 37,
                  "quotes": 0,
                  "reach": 1105,
                  "replies": 4,
                  "reposts": 3,
                  "views": 1690
                }
              ],
              "from": "2026-11-23",
              "platforms": [
                {
                  "followers": {
                    "current": 4812,
                    "gained": 236
                  },
                  "previousFollowers": {
                    "current": 4576,
                    "gained": 198
                  },
                  "previousKept": true,
                  "previousTotals": {
                    "clicks": 71,
                    "engagement": 958,
                    "impressions": 20150,
                    "likes": 731,
                    "posts": 15,
                    "quotes": 9,
                    "reach": 14020,
                    "replies": 118,
                    "reposts": 100,
                    "saves": 25
                  },
                  "totals": {
                    "clicks": 96,
                    "engagement": 1184,
                    "impressions": 24800,
                    "likes": 902,
                    "posts": 18,
                    "quotes": 14,
                    "reach": 17300,
                    "replies": 141,
                    "reposts": 127,
                    "saves": 33
                  },
                  "platform": "instagram"
                }
              ],
              "previous": {
                "from": "2026-11-16",
                "to": "2026-11-22"
              },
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
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/dashboard")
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

        var response = await Client.Analytics.DashboardAsync(
            new DashboardAnalyticsRequest
            {
                From = new DateOnly(2026, 11, 29),
                TimeZone = "timeZone",
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
