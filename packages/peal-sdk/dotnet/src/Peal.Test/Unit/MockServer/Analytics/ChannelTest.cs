using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Analytics;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ChannelTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "channelId": "channelId",
              "days": [
                {
                  "date": "2023-01-15",
                  "followers": 1,
                  "following": 1,
                  "likes": 1,
                  "posts": 1,
                  "quotes": 1,
                  "reach": 1,
                  "replies": 1,
                  "reposts": 1,
                  "views": 1
                },
                {
                  "date": "2023-01-15",
                  "followers": 1,
                  "following": 1,
                  "likes": 1,
                  "posts": 1,
                  "quotes": 1,
                  "reach": 1,
                  "replies": 1,
                  "reposts": 1,
                  "views": 1
                }
              ],
              "followers": {
                "current": 1,
                "gained": 1
              },
              "from": "2023-01-15",
              "platform": "x",
              "timeZone": "timeZone",
              "to": "2023-01-15",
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
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/channels/channelId")
                    .WithParam("timeZone", "timeZone")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.ChannelAsync(
            new ChannelAnalyticsRequest { ChannelId = "channelId", TimeZone = "timeZone" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
              "days": [
                {
                  "date": "2026-11-28",
                  "followers": 4801,
                  "following": 312,
                  "likes": 41,
                  "posts": 386,
                  "quotes": 1,
                  "reach": 1220,
                  "replies": 6,
                  "reposts": 5,
                  "views": 1870
                },
                {
                  "date": "2026-11-29",
                  "followers": 4812,
                  "following": 313,
                  "likes": 37,
                  "posts": 387,
                  "quotes": 0,
                  "reach": 1105,
                  "replies": 4,
                  "reposts": 3,
                  "views": 1690
                }
              ],
              "followers": {
                "current": 4812,
                "gained": 11
              },
              "from": "2026-11-28",
              "platform": "instagram",
              "timeZone": "Europe/Paris",
              "to": "2026-11-29",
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
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/channels/channelId")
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

        var response = await Client.Analytics.ChannelAsync(
            new ChannelAnalyticsRequest
            {
                ChannelId = "channelId",
                From = new DateOnly(2026, 11, 29),
                TimeZone = "timeZone",
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
