using NUnit.Framework;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.CommentRules;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "channelId": "channelId",
                  "channels": [
                    {
                      "channelId": "channelId",
                      "platform": "x",
                      "privateReply": "available",
                      "reply": "available"
                    },
                    {
                      "channelId": "channelId",
                      "platform": "x",
                      "privateReply": "available",
                      "reply": "available"
                    }
                  ],
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "endedReason": "stopped",
                  "holdsPrivateReply": true,
                  "id": "id",
                  "keywords": [
                    "keywords",
                    "keywords"
                  ],
                  "matches": [
                    {
                      "code": "code",
                      "commentId": "commentId",
                      "lookedAt": "2024-01-15T09:30:00.000Z",
                      "outcome": "claimed",
                      "privateCode": "privateCode",
                      "privateReplyId": "privateReplyId",
                      "privateStatus": "sending",
                      "replyId": "replyId"
                    },
                    {
                      "code": "code",
                      "commentId": "commentId",
                      "lookedAt": "2024-01-15T09:30:00.000Z",
                      "outcome": "claimed",
                      "privateCode": "privateCode",
                      "privateReplyId": "privateReplyId",
                      "privateStatus": "sending",
                      "replyId": "replyId"
                    }
                  ],
                  "postId": "postId",
                  "privateReply": "privateReply",
                  "reply": "reply",
                  "startedBy": "startedBy",
                  "status": "active"
                },
                {
                  "channelId": "channelId",
                  "channels": [
                    {
                      "channelId": "channelId",
                      "platform": "x",
                      "privateReply": "available",
                      "reply": "available"
                    },
                    {
                      "channelId": "channelId",
                      "platform": "x",
                      "privateReply": "available",
                      "reply": "available"
                    }
                  ],
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "endedReason": "stopped",
                  "holdsPrivateReply": true,
                  "id": "id",
                  "keywords": [
                    "keywords",
                    "keywords"
                  ],
                  "matches": [
                    {
                      "code": "code",
                      "commentId": "commentId",
                      "lookedAt": "2024-01-15T09:30:00.000Z",
                      "outcome": "claimed",
                      "privateCode": "privateCode",
                      "privateReplyId": "privateReplyId",
                      "privateStatus": "sending",
                      "replyId": "replyId"
                    },
                    {
                      "code": "code",
                      "commentId": "commentId",
                      "lookedAt": "2024-01-15T09:30:00.000Z",
                      "outcome": "claimed",
                      "privateCode": "privateCode",
                      "privateReplyId": "privateReplyId",
                      "privateStatus": "sending",
                      "replyId": "replyId"
                    }
                  ],
                  "postId": "postId",
                  "privateReply": "privateReply",
                  "reply": "reply",
                  "startedBy": "startedBy",
                  "status": "active"
                }
              ],
              "nextCursor": "nextCursor"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/comment-rules")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.CommentRules.ListAsync(
            new ListCommentRulesRequest()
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
                  "channels": [
                    {
                      "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                      "platform": "instagram",
                      "privateReply": "available",
                      "reply": "available"
                    }
                  ],
                  "createdAt": "2026-11-02T09:30:00.000Z",
                  "holdsPrivateReply": true,
                  "id": "019a4c70-9d0e-7bce-8c3d-7e2f5a9b6c1d",
                  "keywords": [
                    "menu",
                    "price"
                  ],
                  "matches": [
                    {
                      "commentId": "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c",
                      "lookedAt": "2026-11-03T10:02:00.000Z",
                      "outcome": "replied",
                      "privateReplyId": "019a4c31-3d4e-7d8a-8e9f-3a8b1c5d2e7f",
                      "privateStatus": "sent",
                      "replyId": "019a4c30-7a8b-7b68-8c7d-1e6f9a3b0c5d"
                    }
                  ],
                  "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
                  "privateReply": "Here is our full menu: https://example.com/menu",
                  "reply": "Thanks! We sent you the menu in a private message.",
                  "startedBy": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
                  "status": "active"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/comment-rules")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.CommentRules.ListAsync(
            new ListCommentRulesRequest()
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
