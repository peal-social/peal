using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Messages;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SetConversationReadTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "read": true
            }
            """;

        const string mockResponse = """
            {
              "channelId": "channelId",
              "id": "id",
              "lastIncomingAt": "2024-01-15T09:30:00.000Z",
              "lastMessageAt": "2024-01-15T09:30:00.000Z",
              "messages": 1,
              "participants": [
                {
                  "displayName": "displayName",
                  "handle": "handle",
                  "platformId": "platformId"
                },
                {
                  "displayName": "displayName",
                  "handle": "handle",
                  "platformId": "platformId"
                }
              ],
              "readAt": "2024-01-15T09:30:00.000Z",
              "request": true,
              "unread": true
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/conversations/conversationId/read")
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

        var response = await Client.Inbox.Messages.SetConversationReadAsync(
            new SetConversationReadMessagesRequest
            {
                ConversationId = "conversationId",
                Read = true,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "read": true
            }
            """;

        const string mockResponse = """
            {
              "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
              "id": "019a4c40-2d3e-7b68-8c7d-1e6f8a3b9c5d",
              "lastIncomingAt": "2026-11-05T08:31:00.000Z",
              "lastMessageAt": "2026-11-05T08:31:00.000Z",
              "messages": 2,
              "participants": [
                {
                  "displayName": "Alex Moreau",
                  "handle": "alexmoreau.example.com",
                  "platformId": "did:plc:synthetic4x7k2m9q"
                }
              ],
              "request": false,
              "unread": true
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/conversations/conversationId/read")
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

        var response = await Client.Inbox.Messages.SetConversationReadAsync(
            new SetConversationReadMessagesRequest
            {
                ConversationId = "conversationId",
                Read = true,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
