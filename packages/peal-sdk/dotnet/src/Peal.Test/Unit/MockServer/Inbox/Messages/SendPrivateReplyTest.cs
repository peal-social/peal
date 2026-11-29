using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Messages;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SendPrivateReplyTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "commentId": "commentId",
              "text": "x"
            }
            """;

        const string mockResponse = """
            {
              "authorId": "authorId",
              "commentId": "commentId",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "reason": "channelUnavailable",
              "ruleId": "ruleId",
              "settledAt": "2024-01-15T09:30:00.000Z",
              "status": "sending",
              "text": "text"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/private-replies")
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

        var response = await Client.Inbox.Messages.SendPrivateReplyAsync(
            new NewInboxPrivateReply { CommentId = "commentId", Text = "x" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "commentId": "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c",
              "text": "Thanks for asking. Here is the link: https://example.com/tasting"
            }
            """;

        const string mockResponse = """
            {
              "authorId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
              "commentId": "019a4c31-1b2c-7c79-9d8e-2f7a0b4c1d6e",
              "createdAt": "2026-11-04T14:20:00.000Z",
              "id": "019a4c31-3d4e-7d8a-8e9f-3a8b1c5d2e7f",
              "settledAt": "2026-11-04T14:20:04.000Z",
              "status": "sent",
              "text": "Thanks for asking. Here is the link to the tasting sign-up: https://example.com/tasting"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/private-replies")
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

        var response = await Client.Inbox.Messages.SendPrivateReplyAsync(
            new NewInboxPrivateReply
            {
                CommentId = "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c",
                Text = "Thanks for asking. Here is the link: https://example.com/tasting",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
