using NUnit.Framework;
using Peal;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Comments;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ModerateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "action": "hide"
            }
            """;

        const string mockResponse = """
            {
              "author": {
                "displayName": "displayName",
                "handle": "handle",
                "platformId": "platformId"
              },
              "forgotten": "expired",
              "id": "id",
              "liked": true,
              "parentId": "parentId",
              "permalink": "permalink",
              "privateReply": {
                "authorId": "authorId",
                "commentId": "commentId",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "reason": "channelUnavailable",
                "ruleId": "ruleId",
                "settledAt": "2024-01-15T09:30:00.000Z",
                "status": "sending",
                "text": "text"
              },
              "privateReplyUntil": "2024-01-15T09:30:00.000Z",
              "receivedAt": "2024-01-15T09:30:00.000Z",
              "state": "new",
              "text": "text",
              "threadId": "threadId",
              "writtenAt": "2024-01-15T09:30:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/commentId/moderation")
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

        var response = await Client.Inbox.Comments.ModerateAsync(
            new ModerateCommentsRequest
            {
                CommentId = "commentId",
                Action = InboxModerationAction.Hide,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "action": "hide"
            }
            """;

        const string mockResponse = """
            {
              "author": {
                "displayName": "Sam Rivers",
                "handle": "@samrivers@social.example.com",
                "platformId": "109876543210987654"
              },
              "forgotten": "expired",
              "id": "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c",
              "liked": false,
              "permalink": "https://social.example.com/@samrivers/113456790123456789",
              "receivedAt": "2026-11-03T09:52:00.000Z",
              "state": "new",
              "text": "Is the winter blend back in the shop this week?",
              "threadId": "019a4c30-1c2d-7e46-8f5a-9b4c6d1e7f3a",
              "writtenAt": "2026-11-03T09:48:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/commentId/moderation")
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

        var response = await Client.Inbox.Comments.ModerateAsync(
            new ModerateCommentsRequest
            {
                CommentId = "commentId",
                Action = InboxModerationAction.Hide,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
