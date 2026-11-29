using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Messages;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ConfirmTest : BaseMockServerTest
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
              "conversationId": "conversationId",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "platformMessageId": "platformMessageId",
              "reason": "channelUnavailable",
              "settledAt": "2024-01-15T09:30:00.000Z",
              "status": "sending",
              "text": "text"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/outgoing/messageId/confirmation")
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

        var response = await Client.Inbox.Messages.ConfirmAsync(
            new ConfirmMessagesRequest { MessageId = "messageId", Sent = true }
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
              "conversationId": "019a4c40-2d3e-7b68-8c7d-1e6f8a3b9c5d",
              "createdAt": "2026-11-05T09:02:00.000Z",
              "id": "019a4c41-4e5f-7e9b-9f0a-4b9c2d6e3f8a",
              "status": "sending",
              "text": "Hi Alex, the order ships tomorrow. We'll send the tracking link."
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/outgoing/messageId/confirmation")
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

        var response = await Client.Inbox.Messages.ConfirmAsync(
            new ConfirmMessagesRequest { MessageId = "messageId", Sent = true }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
