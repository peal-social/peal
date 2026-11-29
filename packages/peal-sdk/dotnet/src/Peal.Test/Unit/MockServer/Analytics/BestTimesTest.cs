using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Analytics;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class BestTimesTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "best": [
                {
                  "hour": 23,
                  "median": "Infinity",
                  "posts": 1,
                  "weekday": "monday"
                },
                {
                  "hour": 23,
                  "median": "Infinity",
                  "posts": 1,
                  "weekday": "monday"
                }
              ],
              "buckets": [
                {
                  "hour": 23,
                  "median": "Infinity",
                  "posts": 1,
                  "weekday": "monday"
                },
                {
                  "hour": 23,
                  "median": "Infinity",
                  "posts": 1,
                  "weekday": "monday"
                }
              ],
              "channelId": "channelId",
              "counted": true,
              "days": 1,
              "enough": true,
              "from": "2023-01-15",
              "minimumPosts": 1,
              "minimumPostsPerHour": 1,
              "platform": "x",
              "posts": 1,
              "recent": 1,
              "timeZone": "timeZone",
              "to": "2023-01-15"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/best-times")
                    .WithParam("channelId", "channelId")
                    .WithParam("timeZone", "timeZone")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.BestTimesAsync(
            new BestTimesAnalyticsRequest { ChannelId = "channelId", TimeZone = "timeZone" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "best": [
                {
                  "hour": 8,
                  "median": 42,
                  "posts": 6,
                  "weekday": "tuesday"
                }
              ],
              "buckets": [
                {
                  "hour": 8,
                  "median": 42,
                  "posts": 6,
                  "weekday": "tuesday"
                },
                {
                  "hour": 18,
                  "posts": 2,
                  "weekday": "thursday"
                }
              ],
              "channelId": "019a2e45-3a4b-7c50-9d6e-7f8a9b0c1d2e",
              "counted": true,
              "days": 90,
              "enough": true,
              "from": "2026-09-01",
              "minimumPosts": 20,
              "minimumPostsPerHour": 3,
              "platform": "mastodon",
              "posts": 41,
              "recent": 2,
              "timeZone": "Europe/Paris",
              "to": "2026-11-29"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/analytics/best-times")
                    .WithParam("channelId", "channelId")
                    .WithParam("timeZone", "timeZone")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Analytics.BestTimesAsync(
            new BestTimesAnalyticsRequest { ChannelId = "channelId", TimeZone = "timeZone" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
