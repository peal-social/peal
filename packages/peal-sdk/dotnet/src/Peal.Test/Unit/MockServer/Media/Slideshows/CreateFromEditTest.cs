using NUnit.Framework;
using Peal.Media_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media.Slideshows;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateFromEditTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "edit": {
                "edit": {
                  "key": "value"
                }
              }
            }
            """;

        const string mockResponse = """
            {
              "aspect": "square",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "durationSeconds": "Infinity",
              "finishedAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "imageMediaIds": [
                "imageMediaIds",
                "imageMediaIds"
              ],
              "mediaId": "mediaId",
              "reason": "unavailable",
              "sandbox": true,
              "startedAt": "2024-01-15T09:30:00.000Z",
              "status": "queued",
              "voiceoverMediaId": "voiceoverMediaId"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/slideshows/edits")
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

        var response = await Client.Media.Slideshows.CreateFromEditAsync(
            new EditRenderRequest
            {
                Edit = new Dictionary<string, object?>()
                {
                    {
                        "edit",
                        new Dictionary<object, object?>() { { "key", "value" } }
                    },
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
              "edit": {
                "output": {
                  "format": "mp4",
                  "resolution": "hd"
                },
                "timeline": {
                  "tracks": [
                    {
                      "clips": [
                        {
                          "asset": {
                            "src": "peal:media/019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                            "type": "image"
                          },
                          "length": 5,
                          "start": 0
                        }
                      ]
                    }
                  ]
                }
              }
            }
            """;

        const string mockResponse = """
            {
              "aspect": "portrait",
              "createdAt": "2026-11-18T14:02:00.000Z",
              "durationSeconds": 8,
              "finishedAt": "2026-11-18T14:03:10.000Z",
              "id": "019a7f56-7f80-7b92-8da3-1e2f3a4b5c6d",
              "imageMediaIds": [
                "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                "019a6c91-2b3c-7d4e-9f50-6b7c8d9e0f12"
              ],
              "mediaId": "019a7f57-8091-7ca3-9eb4-2f3a4b5c6d7e",
              "sandbox": false,
              "startedAt": "2026-11-18T14:02:05.000Z",
              "status": "succeeded",
              "voiceoverMediaId": "019a6c92-3c4d-7e5f-a061-7c8d9e0f1a23"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/slideshows/edits")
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

        var response = await Client.Media.Slideshows.CreateFromEditAsync(
            new EditRenderRequest
            {
                Edit = new Dictionary<string, object?>()
                {
                    {
                        "output",
                        new Dictionary<object, object?>()
                        {
                            { "format", "mp4" },
                            { "resolution", "hd" },
                        }
                    },
                    {
                        "timeline",
                        new Dictionary<object, object?>()
                        {
                            {
                                "tracks",
                                new List<object?>()
                                {
                                    new Dictionary<object, object?>()
                                    {
                                        {
                                            "clips",
                                            new List<object?>()
                                            {
                                                new Dictionary<object, object?>()
                                                {
                                                    {
                                                        "asset",
                                                        new Dictionary<object, object?>()
                                                        {
                                                            {
                                                                "src",
                                                                "peal:media/019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01"
                                                            },
                                                            { "type", "image" },
                                                        }
                                                    },
                                                    { "length", 5 },
                                                    { "start", 0 },
                                                },
                                            }
                                        },
                                    },
                                }
                            },
                        }
                    },
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
