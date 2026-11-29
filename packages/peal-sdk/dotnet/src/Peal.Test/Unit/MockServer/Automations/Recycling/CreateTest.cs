using NUnit.Framework;
using Peal;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.Recycling;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "every": {
                "count": 1,
                "unit": "days"
              },
              "postId": "postId"
            }
            """;

        const string mockResponse = """
            {
              "anchorAt": "2024-01-15T09:30:00.000Z",
              "coming": [
                {
                  "at": "2024-01-15T09:30:00.000Z",
                  "occurrence": 1,
                  "variant": 1
                },
                {
                  "at": "2024-01-15T09:30:00.000Z",
                  "occurrence": 1,
                  "variant": 1
                }
              ],
              "count": 1,
              "createdAt": "2024-01-15T09:30:00.000Z",
              "endedReason": "completed",
              "every": {
                "count": 1,
                "unit": "days"
              },
              "id": "id",
              "lastDueAt": "2024-01-15T09:30:00.000Z",
              "made": 1,
              "nextDueAt": "2024-01-15T09:30:00.000Z",
              "queueId": "queueId",
              "sourcePostId": "sourcePostId",
              "startedBy": "startedBy",
              "startedVia": {
                "id": "id",
                "name": "name",
                "via": "web"
              },
              "status": "active",
              "timeZone": "timeZone",
              "until": "2023-01-15",
              "variants": [
                {
                  "overrides": [
                    {
                      "channelId": "channelId",
                      "media": [
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        },
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        }
                      ],
                      "text": "x"
                    },
                    {
                      "channelId": "channelId",
                      "media": [
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        },
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        }
                      ],
                      "text": "x"
                    }
                  ],
                  "text": "text"
                },
                {
                  "overrides": [
                    {
                      "channelId": "channelId",
                      "media": [
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        },
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        }
                      ],
                      "text": "x"
                    },
                    {
                      "channelId": "channelId",
                      "media": [
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        },
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        }
                      ],
                      "text": "x"
                    }
                  ],
                  "text": "text"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/recycling")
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

        var response = await Client.Automations.Recycling.CreateAsync(
            new NewRecyclingRule
            {
                Count = null,
                Every = new RecyclingInterval { Count = 1, Unit = RecyclingUnit.Days },
                PostId = "postId",
                QueueId = null,
                Until = null,
                Variants = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "count": 6,
              "every": {
                "count": 2,
                "unit": "weeks"
              },
              "postId": "019a6c55-0f1a-7d2b-e4f5-0a6b2c7d9e74",
              "variants": [
                {
                  "text": "Open all summer, as before."
                }
              ]
            }
            """;

        const string mockResponse = """
            {
              "anchorAt": "2026-11-02T09:00:00.000Z",
              "coming": [
                {
                  "at": "2026-11-30T09:00:00.000Z",
                  "occurrence": 3
                },
                {
                  "at": "2026-12-14T09:00:00.000Z",
                  "occurrence": 4,
                  "variant": 1
                },
                {
                  "at": "2026-12-28T09:00:00.000Z",
                  "occurrence": 5
                }
              ],
              "count": 6,
              "createdAt": "2026-10-30T11:15:00.000Z",
              "every": {
                "count": 2,
                "unit": "weeks"
              },
              "id": "019a6d34-9e0f-7c1a-d3e4-9f5a1b6c8d63",
              "lastDueAt": "2026-11-16T09:00:00.000Z",
              "made": 2,
              "nextDueAt": "2026-11-30T09:00:00.000Z",
              "sourcePostId": "019a6c55-0f1a-7d2b-e4f5-0a6b2c7d9e74",
              "startedBy": "5b8e2c1a-7d4f-4e9b-a3c6-1f2e8d7b9a40",
              "startedVia": {
                "via": "web"
              },
              "status": "active",
              "timeZone": "Europe/Paris",
              "variants": [
                {
                  "overrides": [
                    {
                      "channelId": "channelId",
                      "text": "text"
                    }
                  ],
                  "text": "Open all summer, as before."
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/recycling")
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

        var response = await Client.Automations.Recycling.CreateAsync(
            new NewRecyclingRule
            {
                Count = 6,
                Every = new RecyclingInterval { Count = 2, Unit = RecyclingUnit.Weeks },
                PostId = "019a6c55-0f1a-7d2b-e4f5-0a6b2c7d9e74",
                Variants = new List<RecyclingVariant>()
                {
                    new RecyclingVariant { Text = "Open all summer, as before." },
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
