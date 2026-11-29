using NUnit.Framework;
using Peal;
using Peal.Channels;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Channels.Sets;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UpdateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "channelIds": [
                "channelIds",
                "channelIds"
              ],
              "name": "x"
            }
            """;

        const string mockResponse = """
            {
              "channelIds": [
                "channelIds",
                "channelIds"
              ],
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "name": "name",
              "options": [
                {
                  "channelId": "channelId",
                  "options": {
                    "platform": "youtube",
                    "categoryId": "categoryId",
                    "containsSyntheticMedia": true,
                    "defaultLanguage": "defaultLanguage",
                    "embeddable": true,
                    "license": "youtube",
                    "madeForKids": true,
                    "notifySubscribers": true,
                    "privacy": "public",
                    "publicStatsViewable": true,
                    "recordingDate": "recordingDate",
                    "tags": [
                      "tags",
                      "tags"
                    ],
                    "thumbnailMediaId": "thumbnailMediaId",
                    "title": "title"
                  }
                },
                {
                  "channelId": "channelId",
                  "options": {
                    "platform": "youtube",
                    "categoryId": "categoryId",
                    "containsSyntheticMedia": true,
                    "defaultLanguage": "defaultLanguage",
                    "embeddable": true,
                    "license": "youtube",
                    "madeForKids": true,
                    "notifySubscribers": true,
                    "privacy": "public",
                    "publicStatsViewable": true,
                    "recordingDate": "recordingDate",
                    "tags": [
                      "tags",
                      "tags"
                    ],
                    "thumbnailMediaId": "thumbnailMediaId",
                    "title": "title"
                  }
                }
              ],
              "unavailableChannelIds": [
                "unavailableChannelIds",
                "unavailableChannelIds"
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/sets/channelSetId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.Sets.UpdateAsync(
            new UpdateSetsRequest
            {
                ChannelSetId = "channelSetId",
                Body = new ChannelSetDetails
                {
                    ChannelIds = new List<string>() { "channelIds", "channelIds" },
                    Name = "x",
                    Options = null,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "channelIds": [
                "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45"
              ],
              "name": "Social",
              "options": [
                {
                  "channelId": "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                  "options": {
                    "platform": "mastodon"
                  }
                }
              ]
            }
            """;

        const string mockResponse = """
            {
              "channelIds": [
                "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45"
              ],
              "createdAt": "2026-11-05T11:45:00.000Z",
              "id": "019a5c34-5d6e-7f70-ab81-9c0d1e2f3a4b",
              "name": "Social",
              "options": [
                {
                  "channelId": "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                  "options": {
                    "platform": "mastodon"
                  }
                }
              ],
              "unavailableChannelIds": [
                "unavailableChannelIds"
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/sets/channelSetId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.Sets.UpdateAsync(
            new UpdateSetsRequest
            {
                ChannelSetId = "channelSetId",
                Body = new ChannelSetDetails
                {
                    ChannelIds = new List<string>()
                    {
                        "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                        "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45",
                    },
                    Name = "Social",
                    Options = new List<ChannelOptions>()
                    {
                        new ChannelOptions
                        {
                            ChannelId = "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                            Options = new TargetOptions(
                                new TargetOptions.Mastodon(new MastodonOptions())
                            ),
                        },
                    },
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
