using NUnit.Framework;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.FollowUps;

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
                  "approval": "notNeeded",
                  "approvedAt": "2024-01-15T09:30:00.000Z",
                  "approvedBy": "approvedBy",
                  "channels": [
                    {
                      "channelId": "channelId",
                      "comment": "available",
                      "platform": "x",
                      "repost": "available"
                    },
                    {
                      "channelId": "channelId",
                      "comment": "available",
                      "platform": "x",
                      "repost": "available"
                    }
                  ],
                  "channelId": "channelId",
                  "comment": "comment",
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "endedReason": "stopped",
                  "followUps": [
                    {
                      "armedAt": "2024-01-15T09:30:00.000Z",
                      "channelId": "channelId",
                      "id": "id",
                      "kind": "comment",
                      "likes": 1,
                      "notBefore": "2024-01-15T09:30:00.000Z",
                      "permalink": "permalink",
                      "platformPostId": "platformPostId",
                      "postId": "postId",
                      "reason": "reason",
                      "sentAt": "2024-01-15T09:30:00.000Z",
                      "status": "armed",
                      "targetId": "targetId",
                      "triggeredAt": "2024-01-15T09:30:00.000Z",
                      "until": "2024-01-15T09:30:00.000Z"
                    },
                    {
                      "armedAt": "2024-01-15T09:30:00.000Z",
                      "channelId": "channelId",
                      "id": "id",
                      "kind": "comment",
                      "likes": 1,
                      "notBefore": "2024-01-15T09:30:00.000Z",
                      "permalink": "permalink",
                      "platformPostId": "platformPostId",
                      "postId": "postId",
                      "reason": "reason",
                      "sentAt": "2024-01-15T09:30:00.000Z",
                      "status": "armed",
                      "targetId": "targetId",
                      "triggeredAt": "2024-01-15T09:30:00.000Z",
                      "until": "2024-01-15T09:30:00.000Z"
                    }
                  ],
                  "id": "id",
                  "likes": 1,
                  "postId": "postId",
                  "repost": true,
                  "startedBy": "startedBy",
                  "startedVia": {
                    "id": "id",
                    "name": "name",
                    "via": "web"
                  },
                  "status": "active"
                },
                {
                  "approval": "notNeeded",
                  "approvedAt": "2024-01-15T09:30:00.000Z",
                  "approvedBy": "approvedBy",
                  "channels": [
                    {
                      "channelId": "channelId",
                      "comment": "available",
                      "platform": "x",
                      "repost": "available"
                    },
                    {
                      "channelId": "channelId",
                      "comment": "available",
                      "platform": "x",
                      "repost": "available"
                    }
                  ],
                  "channelId": "channelId",
                  "comment": "comment",
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "endedReason": "stopped",
                  "followUps": [
                    {
                      "armedAt": "2024-01-15T09:30:00.000Z",
                      "channelId": "channelId",
                      "id": "id",
                      "kind": "comment",
                      "likes": 1,
                      "notBefore": "2024-01-15T09:30:00.000Z",
                      "permalink": "permalink",
                      "platformPostId": "platformPostId",
                      "postId": "postId",
                      "reason": "reason",
                      "sentAt": "2024-01-15T09:30:00.000Z",
                      "status": "armed",
                      "targetId": "targetId",
                      "triggeredAt": "2024-01-15T09:30:00.000Z",
                      "until": "2024-01-15T09:30:00.000Z"
                    },
                    {
                      "armedAt": "2024-01-15T09:30:00.000Z",
                      "channelId": "channelId",
                      "id": "id",
                      "kind": "comment",
                      "likes": 1,
                      "notBefore": "2024-01-15T09:30:00.000Z",
                      "permalink": "permalink",
                      "platformPostId": "platformPostId",
                      "postId": "postId",
                      "reason": "reason",
                      "sentAt": "2024-01-15T09:30:00.000Z",
                      "status": "armed",
                      "targetId": "targetId",
                      "triggeredAt": "2024-01-15T09:30:00.000Z",
                      "until": "2024-01-15T09:30:00.000Z"
                    }
                  ],
                  "id": "id",
                  "likes": 1,
                  "postId": "postId",
                  "repost": true,
                  "startedBy": "startedBy",
                  "startedVia": {
                    "id": "id",
                    "name": "name",
                    "via": "web"
                  },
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
                    .WithPath("/api/v1/automations/follow-ups")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.FollowUps.ListAsync(new ListFollowUpsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "approval": "notNeeded",
                  "channels": [
                    {
                      "channelId": "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01",
                      "comment": "available",
                      "platform": "bluesky",
                      "repost": "notAsked"
                    }
                  ],
                  "comment": "Thank you all for reading! The winter blend is in shops this week.",
                  "createdAt": "2026-11-17T16:20:00.000Z",
                  "followUps": [
                    {
                      "armedAt": "2026-11-18T09:00:00.000Z",
                      "channelId": "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01",
                      "id": "019a9c03-4e5f-7a68-b1c2-7d3e9f4a6b31",
                      "kind": "comment",
                      "likes": 57,
                      "permalink": "https://bsky.example.com/post/3kxample",
                      "platformPostId": "at://did:plc:synthetic/app.bsky.feed.post/3kxample",
                      "postId": "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
                      "sentAt": "2026-11-18T15:10:00.000Z",
                      "status": "sent",
                      "targetId": "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e41",
                      "triggeredAt": "2026-11-18T15:00:00.000Z"
                    }
                  ],
                  "id": "019a9a12-6d7e-7b89-c2d3-8e4f0a5b7c52",
                  "likes": 50,
                  "postId": "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
                  "repost": false,
                  "startedBy": "5b8e2c1a-7d4f-4e9b-a3c6-1f2e8d7b9a40",
                  "startedVia": {
                    "via": "web"
                  },
                  "status": "active"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/follow-ups")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.FollowUps.ListAsync(new ListFollowUpsRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }
}
