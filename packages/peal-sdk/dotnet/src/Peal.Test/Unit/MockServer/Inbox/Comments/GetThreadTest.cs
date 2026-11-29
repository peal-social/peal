using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Comments;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetThreadTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "abilities": {
                "delete": "available",
                "hide": "available",
                "like": "available",
                "privateReply": "available",
                "read": "available",
                "reply": "available",
                "withdraw": "available"
              },
              "comments": [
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
                },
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
              ],
              "platform": "x",
              "replies": [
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
                },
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
              ],
              "thread": {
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
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/threads/threadId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Comments.GetThreadAsync(
            new GetThreadCommentsRequest { ThreadId = "threadId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "abilities": {
                "delete": "unsupported",
                "hide": "unsupported",
                "like": "available",
                "privateReply": "unsupported",
                "read": "available",
                "reply": "available",
                "withdraw": "available"
              },
              "comments": [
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
              ],
              "platform": "mastodon",
              "replies": [
                {
                  "authorId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
                  "commentId": "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c",
                  "createdAt": "2026-11-03T10:05:00.000Z",
                  "id": "019a4c30-7a8b-7b68-8c7d-1e6f9a3b0c5d",
                  "status": "sending",
                  "text": "@samrivers@social.example.com Yes, from Thursday morning.",
                  "threadId": "019a4c30-1c2d-7e46-8f5a-9b4c6d1e7f3a"
                }
              ],
              "thread": {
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
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/comments/threads/threadId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Comments.GetThreadAsync(
            new GetThreadCommentsRequest { ThreadId = "threadId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
