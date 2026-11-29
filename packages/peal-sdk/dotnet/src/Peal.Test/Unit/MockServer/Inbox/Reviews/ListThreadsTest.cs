using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Reviews;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListThreadsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "averageRating": "Infinity",
                  "channelId": "channelId",
                  "id": "id",
                  "kind": "reviews",
                  "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                  "lastReviewAt": "2024-01-15T09:30:00.000Z",
                  "reviews": 1,
                  "totalReviewCount": 1,
                  "unanswered": 1
                },
                {
                  "averageRating": "Infinity",
                  "channelId": "channelId",
                  "id": "id",
                  "kind": "reviews",
                  "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                  "lastReviewAt": "2024-01-15T09:30:00.000Z",
                  "reviews": 1,
                  "totalReviewCount": 1,
                  "unanswered": 1
                }
              ],
              "nextCursor": "nextCursor"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/threads")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Reviews.ListThreadsAsync(new ListThreadsReviewsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "averageRating": 4.6,
                  "channelId": "019a4c22-7b8c-7fac-8a1b-5c0d3e7f4a9b",
                  "id": "019a4c50-3e4f-7c79-9d8e-2f7a9b4c0d6e",
                  "kind": "reviews",
                  "lastCollectedAt": "2026-11-06T11:27:00.000Z",
                  "lastReviewAt": "2026-11-06T07:40:00.000Z",
                  "reviews": 12,
                  "totalReviewCount": 87,
                  "unanswered": 2
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/threads")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Reviews.ListThreadsAsync(new ListThreadsReviewsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }
}
