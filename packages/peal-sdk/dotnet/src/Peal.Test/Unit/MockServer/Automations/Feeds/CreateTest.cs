using NUnit.Framework;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.Feeds;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "url": "url"
            }
            """;

        const string mockResponse = """
            {
              "feed": {
                "attachPicture": true,
                "channelIds": [
                  "channelIds",
                  "channelIds"
                ],
                "channelSetId": "channelSetId",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "failingSince": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "lastCheckedAt": "2024-01-15T09:30:00.000Z",
                "lastFailure": "timeout",
                "mode": "draft",
                "nextCheckAt": "2024-01-15T09:30:00.000Z",
                "queueId": "queueId",
                "since": "2024-01-15T09:30:00.000Z",
                "startedBy": "startedBy",
                "startedVia": {
                  "id": "id",
                  "name": "name",
                  "via": "web"
                },
                "status": "active",
                "statusAt": "2024-01-15T09:30:00.000Z",
                "stopReason": "unreachable",
                "template": "template",
                "title": "title",
                "updatedAt": "2024-01-15T09:30:00.000Z",
                "url": "url"
              },
              "seen": 1
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/feeds")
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

        var response = await Client.Automations.Feeds.CreateAsync(
            new NewFeed
            {
                AttachPicture = null,
                ChannelIds = null,
                ChannelSetId = null,
                Mode = null,
                QueueId = null,
                Template = null,
                Url = "url",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "attachPicture": true,
              "channelIds": [
                "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01",
                "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e02"
              ],
              "template": "New on the blog: {title}\n\n{link}",
              "url": "https://blog.example.com/feed.xml"
            }
            """;

        const string mockResponse = """
            {
              "feed": {
                "attachPicture": true,
                "channelIds": [
                  "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01",
                  "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e02"
                ],
                "createdAt": "2026-10-05T08:30:00.000Z",
                "id": "019a5b21-8c3d-7f42-9d5e-6e9b3c7f2a14",
                "lastCheckedAt": "2026-11-20T14:04:00.000Z",
                "mode": "draft",
                "nextCheckAt": "2026-11-20T15:04:00.000Z",
                "since": "2026-10-05T08:30:00.000Z",
                "startedBy": "5b8e2c1a-7d4f-4e9b-a3c6-1f2e8d7b9a40",
                "startedVia": {
                  "via": "web"
                },
                "status": "active",
                "template": "New on the blog: {title}\n\n{link}",
                "title": "Harbour Coffee journal",
                "updatedAt": "2026-11-20T14:04:00.000Z",
                "url": "https://blog.example.com/feed.xml"
              },
              "seen": 12
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/feeds")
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

        var response = await Client.Automations.Feeds.CreateAsync(
            new NewFeed
            {
                AttachPicture = true,
                ChannelIds = new List<string>()
                {
                    "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01",
                    "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e02",
                },
                Template = "New on the blog: {title}\n\n{link}",
                Url = "https://blog.example.com/feed.xml",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
