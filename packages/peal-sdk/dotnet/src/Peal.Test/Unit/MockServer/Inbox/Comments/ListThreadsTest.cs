using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Comments;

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
                  "channelId": "channelId",
                  "collectionEnded": "window",
                  "comments": 1,
                  "id": "id",
                  "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                  "lastCommentAt": "2024-01-15T09:30:00.000Z",
                  "permalink": "permalink",
                  "postId": "postId",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "targetId": "targetId",
                  "unanswered": 1
                },
                {
                  "channelId": "channelId",
                  "collectionEnded": "window",
                  "comments": 1,
                  "id": "id",
                  "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                  "lastCommentAt": "2024-01-15T09:30:00.000Z",
                  "permalink": "permalink",
                  "postId": "postId",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "targetId": "targetId",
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
                    .WithPath("/api/v1/inbox/comments/threads")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Comments.ListThreadsAsync(
            new ListThreadsCommentsRequest()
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
                  "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                  "comments": 3,
                  "id": "019a4c30-1c2d-7e46-8f5a-9b4c6d1e7f3a",
                  "lastCollectedAt": "2026-11-03T10:12:00.000Z",
                  "lastCommentAt": "2026-11-03T09:48:00.000Z",
                  "permalink": "https://social.example.com/@harbourcoffee/113456789012345678",
                  "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
                  "publishedAt": "2026-11-02T09:15:00.000Z",
                  "targetId": "019a4c21-6a0b-7c24-8d3e-7f2a4b9c5d18",
                  "unanswered": 1
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/threads")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Comments.ListThreadsAsync(
            new ListThreadsCommentsRequest()
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
