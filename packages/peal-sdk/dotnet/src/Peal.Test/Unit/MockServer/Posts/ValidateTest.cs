using global::System.Globalization;
using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ValidateTest : BaseMockServerTest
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
              "content": {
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
            }
            """;

        const string mockResponse = """
            {
              "awaitsApproval": true,
              "channels": [
                {
                  "channelId": "channelId",
                  "hashtags": {
                    "count": 1,
                    "maximum": 1
                  },
                  "links": {
                    "count": 1,
                    "maximum": 1
                  },
                  "media": {
                    "count": 1,
                    "maximum": 1
                  },
                  "mentions": {
                    "count": 1,
                    "maximum": 1
                  },
                  "parts": [
                    {
                      "hashtags": {
                        "count": 1,
                        "maximum": 1
                      },
                      "links": {
                        "count": 1,
                        "maximum": 1
                      },
                      "media": {
                        "count": 1,
                        "maximum": 1
                      },
                      "mentions": {
                        "count": 1,
                        "maximum": 1
                      },
                      "part": 1,
                      "text": "text",
                      "textCounts": [
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        },
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        }
                      ]
                    },
                    {
                      "hashtags": {
                        "count": 1,
                        "maximum": 1
                      },
                      "links": {
                        "count": 1,
                        "maximum": 1
                      },
                      "media": {
                        "count": 1,
                        "maximum": 1
                      },
                      "mentions": {
                        "count": 1,
                        "maximum": 1
                      },
                      "part": 1,
                      "text": "text",
                      "textCounts": [
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        },
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        }
                      ]
                    }
                  ],
                  "platform": "x",
                  "text": "text",
                  "textCounts": [
                    {
                      "length": 1,
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "length": 1,
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "textNotSent": true,
                  "violations": [
                    {
                      "_tag": "noChannels"
                    },
                    {
                      "_tag": "noChannels"
                    }
                  ]
                },
                {
                  "channelId": "channelId",
                  "hashtags": {
                    "count": 1,
                    "maximum": 1
                  },
                  "links": {
                    "count": 1,
                    "maximum": 1
                  },
                  "media": {
                    "count": 1,
                    "maximum": 1
                  },
                  "mentions": {
                    "count": 1,
                    "maximum": 1
                  },
                  "parts": [
                    {
                      "hashtags": {
                        "count": 1,
                        "maximum": 1
                      },
                      "links": {
                        "count": 1,
                        "maximum": 1
                      },
                      "media": {
                        "count": 1,
                        "maximum": 1
                      },
                      "mentions": {
                        "count": 1,
                        "maximum": 1
                      },
                      "part": 1,
                      "text": "text",
                      "textCounts": [
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        },
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        }
                      ]
                    },
                    {
                      "hashtags": {
                        "count": 1,
                        "maximum": 1
                      },
                      "links": {
                        "count": 1,
                        "maximum": 1
                      },
                      "media": {
                        "count": 1,
                        "maximum": 1
                      },
                      "mentions": {
                        "count": 1,
                        "maximum": 1
                      },
                      "part": 1,
                      "text": "text",
                      "textCounts": [
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        },
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        }
                      ]
                    }
                  ],
                  "platform": "x",
                  "text": "text",
                  "textCounts": [
                    {
                      "length": 1,
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "length": 1,
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "textNotSent": true,
                  "violations": [
                    {
                      "_tag": "noChannels"
                    },
                    {
                      "_tag": "noChannels"
                    }
                  ]
                }
              ],
              "duplicates": [
                {
                  "channelId": "channelId",
                  "postId": "postId"
                },
                {
                  "channelId": "channelId",
                  "postId": "postId"
                }
              ],
              "planLimit": {
                "allowed": 1000000,
                "billingUrl": "billingUrl",
                "limit": "channels",
                "plan": "free",
                "planWithRoom": "starter",
                "used": 1000000
              },
              "queueNoRoom": "noSlots",
              "queueSlot": "2024-01-15T09:30:00.000Z",
              "schedule": "ok",
              "unknownChannels": [
                "unknownChannels",
                "unknownChannels"
              ],
              "unknownMedia": [
                "unknownMedia",
                "unknownMedia"
              ],
              "valid": true,
              "violations": [
                {
                  "_tag": "noChannels"
                },
                {
                  "_tag": "noChannels"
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
                    .WithPath("/api/v1/posts/validate")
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

        var response = await Client.Posts.ValidateAsync(
            new PostToValidate
            {
                AllowDuplicate = null,
                ChannelIds = new List<string>() { "channelIds", "channelIds" },
                ChannelSets = null,
                Content = new PostContent
                {
                    FollowUps = null,
                    Media = new List<MediaAttachment>()
                    {
                        new MediaAttachment { AltText = "altText", MediaId = "mediaId" },
                        new MediaAttachment { AltText = "altText", MediaId = "mediaId" },
                    },
                    Overrides = new List<TextOverride>()
                    {
                        new TextOverride
                        {
                            ChannelId = "channelId",
                            Media = null,
                            Text = "x",
                        },
                        new TextOverride
                        {
                            ChannelId = "channelId",
                            Media = null,
                            Text = "x",
                        },
                    },
                    Poll = null,
                    Text = "text",
                },
                DefaultSignatures = null,
                Options = null,
                ShortenLinks = null,
                SignatureId = null,
                When = null,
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
                "text": "Our winter blend is back on Friday. Come early for a free tasting! #coffee"
              },
              "when": {
                "_tag": "at",
                "at": "2024-01-15T09:30:00.000Z",
                "timeZone": "timeZone"
              }
            }
            """;

        const string mockResponse = """
            {
              "awaitsApproval": false,
              "channels": [
                {
                  "channelId": "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                  "hashtags": {
                    "count": 1
                  },
                  "links": {
                    "count": 0
                  },
                  "media": {
                    "count": 1,
                    "maximum": 4
                  },
                  "mentions": {
                    "count": 0
                  },
                  "parts": [
                    {
                      "hashtags": {
                        "count": 1
                      },
                      "links": {
                        "count": 1
                      },
                      "media": {
                        "count": 1
                      },
                      "mentions": {
                        "count": 1
                      },
                      "part": 1,
                      "text": "text",
                      "textCounts": [
                        {
                          "length": 1,
                          "maximum": 1,
                          "unit": "graphemes"
                        }
                      ]
                    }
                  ],
                  "platform": "mastodon",
                  "text": "Our winter blend is back on Friday. Come early for a free tasting! #coffee",
                  "textCounts": [
                    {
                      "length": 74,
                      "maximum": 500,
                      "unit": "codePoints"
                    }
                  ],
                  "textNotSent": true,
                  "violations": [
                    {
                      "_tag": "noChannels"
                    }
                  ]
                }
              ],
              "duplicates": [
                {
                  "channelId": "channelId",
                  "postId": "postId"
                }
              ],
              "queueNoRoom": "noSlots",
              "queueSlot": "2024-01-15T09:30:00.000Z",
              "schedule": "ok",
              "unknownChannels": [
                "unknownChannels"
              ],
              "unknownMedia": [
                "unknownMedia"
              ],
              "valid": true,
              "violations": [
                {
                  "_tag": "noChannels"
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
                    .WithPath("/api/v1/posts/validate")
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

        var response = await Client.Posts.ValidateAsync(
            new PostToValidate
            {
                ChannelIds = new List<string>()
                {
                    "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                    "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45",
                },
                Content = new PostContent
                {
                    FollowUps = new List<PostPart>()
                    {
                        new PostPart
                        {
                            DelaySeconds = 1,
                            Media = new List<MediaAttachment>()
                            {
                                new MediaAttachment { AltText = "altText", MediaId = "mediaId" },
                            },
                            Overrides = new List<TextOverride>()
                            {
                                new TextOverride { ChannelId = "channelId", Text = "text" },
                            },
                            Text = "text",
                        },
                    },
                    Media = new List<MediaAttachment>()
                    {
                        new MediaAttachment
                        {
                            AltText = "A cup of coffee on a wooden counter",
                            MediaId = "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                        },
                    },
                    Overrides = new List<TextOverride>()
                    {
                        new TextOverride { ChannelId = "channelId", Text = "text" },
                    },
                    Text =
                        "Our winter blend is back on Friday. Come early for a free tasting! #coffee",
                },
                When = new PostTiming(
                    new PostTiming.At(
                        new PostTimingAt
                        {
                            At = DateTime.Parse(
                                "2024-01-15T09:30:00.000Z",
                                null,
                                DateTimeStyles.AdjustToUniversal
                            ),
                            TimeZone = "timeZone",
                        }
                    )
                ),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
