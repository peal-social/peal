using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Approvals;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "approvals": [
                {
                  "decision": {
                    "at": "2024-01-15T09:30:00.000Z",
                    "by": {
                      "kind": "member",
                      "linkId": "linkId",
                      "name": "name",
                      "userId": "userId"
                    }
                  },
                  "id": "id",
                  "postId": "postId",
                  "requestedAt": "2024-01-15T09:30:00.000Z",
                  "requestedBy": "requestedBy",
                  "requestedByName": "requestedByName",
                  "requestedVia": "member",
                  "schedule": {
                    "at": "2024-01-15T09:30:00.000Z",
                    "timeZone": "timeZone"
                  },
                  "status": "pending",
                  "subjectHash": "subjectHash"
                },
                {
                  "decision": {
                    "at": "2024-01-15T09:30:00.000Z",
                    "by": {
                      "kind": "member",
                      "linkId": "linkId",
                      "name": "name",
                      "userId": "userId"
                    }
                  },
                  "id": "id",
                  "postId": "postId",
                  "requestedAt": "2024-01-15T09:30:00.000Z",
                  "requestedBy": "requestedBy",
                  "requestedByName": "requestedByName",
                  "requestedVia": "member",
                  "schedule": {
                    "at": "2024-01-15T09:30:00.000Z",
                    "timeZone": "timeZone"
                  },
                  "status": "pending",
                  "subjectHash": "subjectHash"
                }
              ],
              "channels": [
                {
                  "channelId": "channelId",
                  "followUps": [
                    {
                      "delaySeconds": 1,
                      "media": [
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        },
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        }
                      ],
                      "text": "text"
                    },
                    {
                      "delaySeconds": 1,
                      "media": [
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        },
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        }
                      ],
                      "text": "text"
                    }
                  ],
                  "handle": "handle",
                  "media": [
                    {
                      "altText": "altText",
                      "kind": "image",
                      "mediaId": "mediaId",
                      "url": "url"
                    },
                    {
                      "altText": "altText",
                      "kind": "image",
                      "mediaId": "mediaId",
                      "url": "url"
                    }
                  ],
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
                  "platform": "x",
                  "text": "text"
                },
                {
                  "channelId": "channelId",
                  "followUps": [
                    {
                      "delaySeconds": 1,
                      "media": [
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        },
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        }
                      ],
                      "text": "text"
                    },
                    {
                      "delaySeconds": 1,
                      "media": [
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        },
                        {
                          "altText": "altText",
                          "kind": "image",
                          "mediaId": "mediaId",
                          "url": "url"
                        }
                      ],
                      "text": "text"
                    }
                  ],
                  "handle": "handle",
                  "media": [
                    {
                      "altText": "altText",
                      "kind": "image",
                      "mediaId": "mediaId",
                      "url": "url"
                    },
                    {
                      "altText": "altText",
                      "kind": "image",
                      "mediaId": "mediaId",
                      "url": "url"
                    }
                  ],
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
                  "platform": "x",
                  "text": "text"
                }
              ],
              "comments": [
                {
                  "anchor": {
                    "channelId": "channelId",
                    "selection": {
                      "located": {
                        "end": 1,
                        "start": 1
                      },
                      "quote": "quote",
                      "start": 1
                    }
                  },
                  "author": {
                    "kind": "member",
                    "linkId": "linkId",
                    "name": "name",
                    "userId": "userId"
                  },
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "id": "id",
                  "parentId": "parentId",
                  "postId": "postId",
                  "resolved": {
                    "at": "2024-01-15T09:30:00.000Z",
                    "by": {
                      "kind": "member",
                      "linkId": "linkId",
                      "name": "name",
                      "userId": "userId"
                    }
                  },
                  "text": "text"
                },
                {
                  "anchor": {
                    "channelId": "channelId",
                    "selection": {
                      "located": {
                        "end": 1,
                        "start": 1
                      },
                      "quote": "quote",
                      "start": 1
                    }
                  },
                  "author": {
                    "kind": "member",
                    "linkId": "linkId",
                    "name": "name",
                    "userId": "userId"
                  },
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "id": "id",
                  "parentId": "parentId",
                  "postId": "postId",
                  "resolved": {
                    "at": "2024-01-15T09:30:00.000Z",
                    "by": {
                      "kind": "member",
                      "linkId": "linkId",
                      "name": "name",
                      "userId": "userId"
                    }
                  },
                  "text": "text"
                }
              ],
              "media": [
                {
                  "altText": "altText",
                  "kind": "image",
                  "mediaId": "mediaId",
                  "url": "url"
                },
                {
                  "altText": "altText",
                  "kind": "image",
                  "mediaId": "mediaId",
                  "url": "url"
                }
              ],
              "poll": {
                "choices": [
                  "choices",
                  "choices"
                ],
                "durationMinutes": 43829,
                "multipleChoice": true
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Approvals.GetAsync(
            new GetApprovalsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "approvals": [
                {
                  "id": "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a",
                  "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
                  "requestedAt": "2026-11-07T15:00:00.000Z",
                  "requestedBy": "019a4c1f-4d9e-7f57-9b6c-0d5e7f2a8b4d",
                  "requestedByName": "Casey Martin",
                  "requestedVia": "member",
                  "schedule": {
                    "at": "2026-11-10T08:00:00.000Z",
                    "timeZone": "Europe/Paris"
                  },
                  "status": "pending",
                  "subjectHash": "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e"
                }
              ],
              "channels": [
                {
                  "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                  "followUps": [
                    {
                      "delaySeconds": 1,
                      "media": [
                        {
                          "altText": "altText",
                          "mediaId": "mediaId"
                        }
                      ],
                      "text": "text"
                    }
                  ],
                  "handle": "harbourcoffee",
                  "media": [
                    {
                      "altText": "altText",
                      "mediaId": "mediaId"
                    }
                  ],
                  "platform": "instagram",
                  "text": "Our new winter blend lands on Thursday."
                }
              ],
              "comments": [
                {
                  "anchor": {
                    "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                    "selection": {
                      "located": {
                        "end": 20,
                        "start": 8
                      },
                      "quote": "winter blend",
                      "start": 8
                    }
                  },
                  "author": {
                    "kind": "member",
                    "name": "Robin Clarke",
                    "userId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29"
                  },
                  "createdAt": "2026-11-07T16:20:00.000Z",
                  "id": "019a4c61-1a2b-7cdf-9d4e-8f3a6b0c7d2e",
                  "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
                  "text": "Can we say which days it is on sale?"
                }
              ],
              "media": [
                {
                  "altText": "A bag of coffee beans on a wooden counter.",
                  "kind": "image",
                  "mediaId": "019a4c23-2c3d-7def-8e5f-9a4b7c1d8e3f",
                  "url": "https://media.example.com/019a4c23-2c3d-7def-8e5f-9a4b7c1d8e3f.jpg"
                }
              ],
              "poll": {
                "choices": [
                  "choices"
                ],
                "durationMinutes": 1,
                "multipleChoice": true
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Approvals.GetAsync(
            new GetApprovalsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
