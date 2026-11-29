using NUnit.Framework;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.Feeds;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ItemsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "digest": "digest",
                  "itemAt": "2024-01-15T09:30:00.000Z",
                  "outcome": "made",
                  "pictureSkipped": "notPublic",
                  "postId": "postId",
                  "reason": "existing",
                  "seenAt": "2024-01-15T09:30:00.000Z"
                },
                {
                  "digest": "digest",
                  "itemAt": "2024-01-15T09:30:00.000Z",
                  "outcome": "made",
                  "pictureSkipped": "notPublic",
                  "postId": "postId",
                  "reason": "existing",
                  "seenAt": "2024-01-15T09:30:00.000Z"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/feeds/feedId/items")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.Feeds.ItemsAsync(
            new ItemsFeedsRequest { FeedId = "feedId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "digest": "159951a48e87a3eb68276d974bca21b441377661a48bac67db4b1fc9f4a7eddc",
                  "itemAt": "2026-11-20T13:45:00.000Z",
                  "outcome": "made",
                  "postId": "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
                  "seenAt": "2026-11-20T14:04:00.000Z"
                },
                {
                  "digest": "b5dc66e9fbded5ac5ea392cadf1c9c4328254bf213fd7a4fa6a312e4bc15d7f3",
                  "itemAt": "2026-10-01T07:00:00.000Z",
                  "outcome": "skipped",
                  "reason": "existing",
                  "seenAt": "2026-10-05T08:30:00.000Z"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/feeds/feedId/items")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.Feeds.ItemsAsync(
            new ItemsFeedsRequest { FeedId = "feedId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
