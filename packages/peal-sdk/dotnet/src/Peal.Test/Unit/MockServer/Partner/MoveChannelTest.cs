using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class MoveChannelTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "toWorkspaceId": "toWorkspaceId"
            }
            """;

        const string mockResponse = """
            {
              "channel": {
                "avatarUrl": "avatarUrl",
                "connection": "instagramLogin",
                "displayName": "displayName",
                "handle": "handle",
                "id": "id",
                "label": "label",
                "platform": "x",
                "status": {
                  "_tag": "active"
                },
                "tokenExpiresAt": "2024-01-15T09:30:00.000Z"
              },
              "postsLeft": 1
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/workspaces/workspaceId/channels/channelId/move")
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

        var response = await Client.Partner.MoveChannelAsync(
            new ChannelMove
            {
                WorkspaceId = "workspaceId",
                ChannelId = "channelId",
                ToWorkspaceId = "toWorkspaceId",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "toWorkspaceId": "3d6f9b2e-4a7c-4e1d-8f3b-5c7e9a1d3f6b"
            }
            """;

        const string mockResponse = """
            {
              "channel": {
                "avatarUrl": "https://media.example.com/avatars/harbourcoffee.jpg",
                "displayName": "Harbour Coffee",
                "handle": "@harbourcoffee@social.example.com",
                "id": "019ae7d2-4f5a-7b6c-8d7e-9f0a1b2c3d4e",
                "platform": "mastodon",
                "status": {
                  "_tag": "active"
                }
              },
              "postsLeft": 2
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/workspaces/workspaceId/channels/channelId/move")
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

        var response = await Client.Partner.MoveChannelAsync(
            new ChannelMove
            {
                WorkspaceId = "workspaceId",
                ChannelId = "channelId",
                ToWorkspaceId = "3d6f9b2e-4a7c-4e1d-8f3b-5c7e9a1d3f6b",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
