using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ImportTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "csv": "csv"
            }
            """;

        const string mockResponse = """
            {
              "created": 1,
              "dryRun": true,
              "rows": [
                {
                  "_tag": "created",
                  "post": {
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
                              "text": "x"
                            },
                            {
                              "channelId": "channelId",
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
                              "text": "x"
                            },
                            {
                              "channelId": "channelId",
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
                  },
                  "replayed": true,
                  "row": 1
                },
                {
                  "_tag": "created",
                  "post": {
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
                              "text": "x"
                            },
                            {
                              "channelId": "channelId",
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
                              "text": "x"
                            },
                            {
                              "channelId": "channelId",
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
                  },
                  "replayed": true,
                  "row": 1
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/import")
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

        var response = await Client.Posts.ImportAsync(
            new PostImport { Csv = "csv", DryRun = null }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "csv": "text,channels,at,time_zone\n\"Winter blend is back, come early!\",019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34,2026-11-20 09:00,Europe/London\n",
              "dryRun": true
            }
            """;

        const string mockResponse = """
            {
              "created": 0,
              "dryRun": true,
              "rows": [
                {
                  "_tag": "valid",
                  "row": 1
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/import")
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

        var response = await Client.Posts.ImportAsync(
            new PostImport
            {
                Csv =
                    "text,channels,at,time_zone\n\"Winter blend is back, come early!\",019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34,2026-11-20 09:00,Europe/London\n",
                DryRun = true,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
