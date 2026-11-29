using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Messages;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetConversationTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "abilities": {
                "read": "available",
                "send": "available"
              },
              "conversation": {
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
              },
              "messages": [
                {
                  "attachments": 1,
                  "conversationId": "conversationId",
                  "fromAccount": true,
                  "id": "id",
                  "senderPlatformId": "senderPlatformId",
                  "sentAt": "2024-01-15T09:30:00.000Z",
                  "text": "text"
                },
                {
                  "attachments": 1,
                  "conversationId": "conversationId",
                  "fromAccount": true,
                  "id": "id",
                  "senderPlatformId": "senderPlatformId",
                  "sentAt": "2024-01-15T09:30:00.000Z",
                  "text": "text"
                }
              ],
              "nextCursor": "nextCursor",
              "platform": "x",
              "sent": [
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
                },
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
              ],
              "window": {
                "closesAt": "2024-01-15T09:30:00.000Z",
                "open": true,
                "personClosesAt": "2024-01-15T09:30:00.000Z"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/conversations/conversationId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Messages.GetConversationAsync(
            new GetConversationMessagesRequest { ConversationId = "conversationId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "abilities": {
                "read": "available",
                "send": "available"
              },
              "conversation": {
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
              },
              "messages": [
                {
                  "attachments": 0,
                  "conversationId": "019a4c40-2d3e-7b68-8c7d-1e6f8a3b9c5d",
                  "fromAccount": false,
                  "id": "019a4c40-5f6a-7c79-9d8e-2f7a9b4c1d6e",
                  "senderPlatformId": "did:plc:synthetic4x7k2m9q",
                  "sentAt": "2026-11-05T08:31:00.000Z",
                  "text": "Hello! When will my order ship?"
                }
              ],
              "platform": "bluesky",
              "sent": [
                {
                  "authorId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
                  "conversationId": "019a4c40-2d3e-7b68-8c7d-1e6f8a3b9c5d",
                  "createdAt": "2026-11-05T09:02:00.000Z",
                  "id": "019a4c41-4e5f-7e9b-9f0a-4b9c2d6e3f8a",
                  "status": "sending",
                  "text": "Hi Alex, the order ships tomorrow. We'll send the tracking link."
                }
              ],
              "window": {
                "open": true
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/conversations/conversationId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Messages.GetConversationAsync(
            new GetConversationMessagesRequest { ConversationId = "conversationId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
