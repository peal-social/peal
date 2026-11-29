using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Comments;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ConfirmReplyTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "sent": true
            }
            """;

        const string mockResponse = """
            {
              "authorId": "authorId",
              "commentId": "commentId",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "permalink": "permalink",
              "reason": "channelUnavailable",
              "settledAt": "2024-01-15T09:30:00.000Z",
              "status": "sending",
              "text": "text",
              "threadId": "threadId"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/replies/replyId/confirmation")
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

        var response = await Client.Inbox.Comments.ConfirmReplyAsync(
            new ConfirmReplyCommentsRequest { ReplyId = "replyId", Sent = true }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "sent": true
            }
            """;

        const string mockResponse = """
            {
              "authorId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
              "commentId": "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c",
              "createdAt": "2026-11-03T10:05:00.000Z",
              "id": "019a4c30-7a8b-7b68-8c7d-1e6f9a3b0c5d",
              "status": "sending",
              "text": "@samrivers@social.example.com Yes, from Thursday morning.",
              "threadId": "019a4c30-1c2d-7e46-8f5a-9b4c6d1e7f3a"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/replies/replyId/confirmation")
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

        var response = await Client.Inbox.Comments.ConfirmReplyAsync(
            new ConfirmReplyCommentsRequest { ReplyId = "replyId", Sent = true }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
