using global::System.Globalization;
using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ScheduleTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "at": "2024-01-15T09:30:00.000Z",
              "channelIds": [
                "channelIds",
                "channelIds"
              ],
              "timeZone": "timeZone"
            }
            """;

        const string mockResponse = """
            {
              "authorId": "authorId",
              "content": {
                "followUps": [
                  {
                    "delaySeconds": 86400,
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
                    "delaySeconds": 86400,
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
                ],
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
                "poll": {
                  "choices": [
                    "choices",
                    "choices"
                  ],
                  "durationMinutes": 43829,
                  "multipleChoice": true
                },
                "text": "text"
              },
              "createdVia": {
                "id": "id",
                "name": "name",
                "via": "web"
              },
              "id": "id",
              "occurrence": 1,
              "outcome": "published",
              "queueId": "queueId",
              "recyclingId": "recyclingId",
              "schedule": {
                "at": "2024-01-15T09:30:00.000Z",
                "timeZone": "timeZone"
              },
              "scheduledBy": "scheduledBy",
              "scheduledVia": {
                "id": "id",
                "name": "name",
                "via": "web"
              },
              "shortenLinks": true,
              "status": "draft",
              "tagIds": [
                "tagIds",
                "tagIds"
              ],
              "targets": [
                {
                  "channelId": "channelId",
                  "dropped": true,
                  "editedAt": "2024-01-15T09:30:00.000Z",
                  "failureReason": "contentRejected",
                  "id": "id",
                  "keptPrivate": true,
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
                  },
                  "parts": {
                    "count": 1,
                    "live": [
                      {
                        "index": 1,
                        "permalink": "permalink",
                        "platformPostId": "platformPostId",
                        "publishedAt": "2024-01-15T09:30:00.000Z"
                      },
                      {
                        "index": 1,
                        "permalink": "permalink",
                        "platformPostId": "platformPostId",
                        "publishedAt": "2024-01-15T09:30:00.000Z"
                      }
                    ]
                  },
                  "partsLeftOut": true,
                  "permalink": "permalink",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "removedAt": "2024-01-15T09:30:00.000Z",
                  "round": 1,
                  "status": "pending",
                  "thumbnailNotSet": true,
                  "unconfirmedReason": "noResponse"
                },
                {
                  "channelId": "channelId",
                  "dropped": true,
                  "editedAt": "2024-01-15T09:30:00.000Z",
                  "failureReason": "contentRejected",
                  "id": "id",
                  "keptPrivate": true,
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
                  },
                  "parts": {
                    "count": 1,
                    "live": [
                      {
                        "index": 1,
                        "permalink": "permalink",
                        "platformPostId": "platformPostId",
                        "publishedAt": "2024-01-15T09:30:00.000Z"
                      },
                      {
                        "index": 1,
                        "permalink": "permalink",
                        "platformPostId": "platformPostId",
                        "publishedAt": "2024-01-15T09:30:00.000Z"
                      }
                    ]
                  },
                  "partsLeftOut": true,
                  "permalink": "permalink",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "removedAt": "2024-01-15T09:30:00.000Z",
                  "round": 1,
                  "status": "pending",
                  "thumbnailNotSet": true,
                  "unconfirmedReason": "noResponse"
                }
              ],
              "warnings": [
                {
                  "_tag": "channelsDropped",
                  "channelIds": [
                    "channelIds",
                    "channelIds"
                  ],
                  "channelSetId": "channelSetId",
                  "channelSetName": "channelSetName"
                },
                {
                  "_tag": "channelsDropped",
                  "channelIds": [
                    "channelIds",
                    "channelIds"
                  ],
                  "channelSetId": "channelSetId",
                  "channelSetName": "channelSetName"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/schedule")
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

        var response = await Client.Posts.ScheduleAsync(
            new SchedulePost
            {
                PostId = "postId",
                At = DateTime.Parse(
                    "2024-01-15T09:30:00.000Z",
                    null,
                    DateTimeStyles.AdjustToUniversal
                ),
                ChannelIds = new List<string>() { "channelIds", "channelIds" },
                TimeZone = "timeZone",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "at": "2026-11-20T09:00:00.000Z",
              "channelIds": [
                "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45"
              ],
              "timeZone": "Europe/London"
            }
            """;

        const string mockResponse = """
            {
              "authorId": "4b8e2c1d-7f3a-4e9b-a6d5-2c1f8e7b3a90",
              "content": {
                "followUps": [
                  {
                    "delaySeconds": 1,
                    "media": [
                      {
                        "altText": "altText",
                        "mediaId": "mediaId"
                      }
                    ],
                    "overrides": [
                      {
                        "channelId": "channelId",
                        "text": "text"
                      }
                    ],
                    "text": "text"
                  }
                ],
                "media": [
                  {
                    "altText": "A cup of coffee on a wooden counter",
                    "mediaId": "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01"
                  }
                ],
                "overrides": [
                  {
                    "channelId": "channelId",
                    "text": "text"
                  }
                ],
                "poll": {
                  "choices": [
                    "choices"
                  ],
                  "durationMinutes": 1,
                  "multipleChoice": true
                },
                "text": "Our winter blend is back on Friday. Come early for a free tasting! #coffee"
              },
              "createdVia": {
                "via": "web"
              },
              "id": "019a6d2e-4c1b-7a3f-8e2d-1b9c4f7a2e10",
              "outcome": "published",
              "schedule": {
                "at": "2026-11-20T09:00:00.000Z",
                "timeZone": "Europe/London"
              },
              "scheduledBy": "4b8e2c1d-7f3a-4e9b-a6d5-2c1f8e7b3a90",
              "scheduledVia": {
                "via": "web"
              },
              "shortenLinks": false,
              "status": "finished",
              "tagIds": [
                "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03"
              ],
              "targets": [
                {
                  "channelId": "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                  "dropped": true,
                  "id": "019a6d2e-4c1c-7b40-9f3e-2c0d5a8b3f21",
                  "keptPrivate": true,
                  "options": {
                    "platform": "mastodon"
                  },
                  "parts": {
                    "count": 1,
                    "live": [
                      {
                        "index": 0,
                        "permalink": "https://social.example.com/@harbourcoffee/113501234567890123",
                        "platformPostId": "113501234567890123",
                        "publishedAt": "2026-11-20T09:00:04.000Z"
                      }
                    ]
                  },
                  "partsLeftOut": true,
                  "permalink": "https://social.example.com/@harbourcoffee/113501234567890123",
                  "publishedAt": "2026-11-20T09:00:04.000Z",
                  "round": 1,
                  "status": "published",
                  "thumbnailNotSet": true
                },
                {
                  "channelId": "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45",
                  "dropped": true,
                  "id": "019a6d2e-4c1d-7c51-a04f-3d1e6b9c4032",
                  "keptPrivate": true,
                  "parts": {
                    "count": 1,
                    "live": [
                      {
                        "index": 0,
                        "permalink": "https://bsky.example.com/profile/harbourcoffee.example.com/post/3lexampl2bq2a",
                        "platformPostId": "at://did:plc:examplehandle0001/app.bsky.feed.post/3lexampl2bq2a",
                        "publishedAt": "2026-11-20T09:00:06.000Z"
                      }
                    ]
                  },
                  "partsLeftOut": true,
                  "permalink": "https://bsky.example.com/profile/harbourcoffee.example.com/post/3lexampl2bq2a",
                  "publishedAt": "2026-11-20T09:00:06.000Z",
                  "round": 1,
                  "status": "published",
                  "thumbnailNotSet": true
                }
              ],
              "warnings": [
                {
                  "_tag": "channelsDropped",
                  "channelIds": [
                    "channelIds"
                  ],
                  "channelSetId": "channelSetId",
                  "channelSetName": "channelSetName"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/schedule")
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

        var response = await Client.Posts.ScheduleAsync(
            new SchedulePost
            {
                PostId = "postId",
                At = DateTime.Parse(
                    "2026-11-20T09:00:00.000Z",
                    null,
                    DateTimeStyles.AdjustToUniversal
                ),
                ChannelIds = new List<string>()
                {
                    "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                    "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45",
                },
                TimeZone = "Europe/London",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
