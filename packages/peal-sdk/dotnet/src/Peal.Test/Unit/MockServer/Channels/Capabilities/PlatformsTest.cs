using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Channels.Capabilities;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class PlatformsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "analytics": {
                  "accountNumbers": [
                    "followers",
                    "followers"
                  ],
                  "perPost": true,
                  "postCounts": [
                    "likes",
                    "likes"
                  ]
                },
                "followUps": {
                  "commentNeeds": "pageAdministrator",
                  "commentTextLimits": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "kind": "thread",
                  "maxCount": 1
                },
                "livePost": {
                  "edit": true,
                  "editBlockedBy": "noApi",
                  "unpublish": true,
                  "unpublishBlockedBy": "noApi"
                },
                "lookups": [
                  {
                    "fills": [
                      "fills",
                      "fills"
                    ],
                    "input": [
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      },
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      }
                    ],
                    "name": "youtubeVideoCategories",
                    "paged": true,
                    "platform": "x"
                  },
                  {
                    "fills": [
                      "fills",
                      "fills"
                    ],
                    "input": [
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      },
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      }
                    ],
                    "name": "youtubeVideoCategories",
                    "paged": true,
                    "platform": "x"
                  }
                ],
                "media": {
                  "altText": {
                    "maxLength": 1,
                    "shown": true
                  },
                  "formats": [
                    {
                      "contentType": "image/gif",
                      "kind": "image",
                      "maxAspectRatio": 1.1,
                      "maxByteSize": 1000000,
                      "maxDurationMs": 1,
                      "maxMediaWith": 1,
                      "maxPixels": 1,
                      "maxSide": 1,
                      "maxSideSum": 1,
                      "minAspectRatio": 1.1,
                      "minByteSize": 1000000,
                      "minDurationMs": 1,
                      "minSide": 1
                    },
                    {
                      "contentType": "image/gif",
                      "kind": "image",
                      "maxAspectRatio": 1.1,
                      "maxByteSize": 1000000,
                      "maxDurationMs": 1,
                      "maxMediaWith": 1,
                      "maxPixels": 1,
                      "maxSide": 1,
                      "maxSideSum": 1,
                      "minAspectRatio": 1.1,
                      "minByteSize": 1000000,
                      "minDurationMs": 1,
                      "minSide": 1
                    }
                  ],
                  "maxCount": 1,
                  "maxTotalByteSize": 1000000,
                  "maxVideos": 1,
                  "mixesKinds": true,
                  "required": true
                },
                "options": {
                  "constraints": [
                    {
                      "_tag": "needsOneOf",
                      "field": "field",
                      "oneOf": [
                        "oneOf",
                        "oneOf"
                      ]
                    },
                    {
                      "_tag": "needsOneOf",
                      "field": "field",
                      "oneOf": [
                        "oneOf",
                        "oneOf"
                      ]
                    }
                  ],
                  "fields": [
                    {
                      "contentTypes": [
                        "contentTypes",
                        "contentTypes"
                      ],
                      "forbiddenCharacters": [
                        "forbiddenCharacters",
                        "forbiddenCharacters"
                      ],
                      "ifLeftOut": true,
                      "lookup": "youtubeVideoCategories",
                      "maxByteSize": 1000000,
                      "maxLength": 1,
                      "maximum": 1,
                      "minimum": 1,
                      "name": "name",
                      "pattern": "pattern",
                      "required": true,
                      "type": "boolean",
                      "values": [
                        "values",
                        "values"
                      ]
                    },
                    {
                      "contentTypes": [
                        "contentTypes",
                        "contentTypes"
                      ],
                      "forbiddenCharacters": [
                        "forbiddenCharacters",
                        "forbiddenCharacters"
                      ],
                      "ifLeftOut": true,
                      "lookup": "youtubeVideoCategories",
                      "maxByteSize": 1000000,
                      "maxLength": 1,
                      "maximum": 1,
                      "minimum": 1,
                      "name": "name",
                      "pattern": "pattern",
                      "required": true,
                      "type": "boolean",
                      "values": [
                        "values",
                        "values"
                      ]
                    }
                  ]
                },
                "platform": "x",
                "poll": {
                  "choiceLimit": {
                    "maximum": 1,
                    "unit": "graphemes"
                  },
                  "durationMinutes": {
                    "maximum": 1,
                    "minimum": 1
                  },
                  "maxChoices": 1,
                  "minChoices": 1,
                  "multipleChoice": true
                },
                "postFormats": [
                  {
                    "description": "description",
                    "media": {
                      "altText": {
                        "maxLength": 1,
                        "shown": true
                      },
                      "formats": [
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        },
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        }
                      ],
                      "maxCount": 1,
                      "maxTotalByteSize": 1000000,
                      "maxVideos": 1,
                      "mixesKinds": true,
                      "required": true
                    },
                    "name": "name",
                    "sendsText": true
                  },
                  {
                    "description": "description",
                    "media": {
                      "altText": {
                        "maxLength": 1,
                        "shown": true
                      },
                      "formats": [
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        },
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        }
                      ],
                      "maxCount": 1,
                      "maxTotalByteSize": 1000000,
                      "maxVideos": 1,
                      "mixesKinds": true,
                      "required": true
                    },
                    "name": "name",
                    "sendsText": true
                  }
                ],
                "text": {
                  "forbiddenCharacters": [
                    "forbiddenCharacters",
                    "forbiddenCharacters"
                  ],
                  "limits": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "limitsWithMedia": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "maxHashtags": 1,
                  "maxLinks": 1,
                  "maxMentions": 1
                },
                "version": 1
              },
              {
                "analytics": {
                  "accountNumbers": [
                    "followers",
                    "followers"
                  ],
                  "perPost": true,
                  "postCounts": [
                    "likes",
                    "likes"
                  ]
                },
                "followUps": {
                  "commentNeeds": "pageAdministrator",
                  "commentTextLimits": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "kind": "thread",
                  "maxCount": 1
                },
                "livePost": {
                  "edit": true,
                  "editBlockedBy": "noApi",
                  "unpublish": true,
                  "unpublishBlockedBy": "noApi"
                },
                "lookups": [
                  {
                    "fills": [
                      "fills",
                      "fills"
                    ],
                    "input": [
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      },
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      }
                    ],
                    "name": "youtubeVideoCategories",
                    "paged": true,
                    "platform": "x"
                  },
                  {
                    "fills": [
                      "fills",
                      "fills"
                    ],
                    "input": [
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      },
                      {
                        "contentTypes": [
                          "contentTypes",
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters",
                          "forbiddenCharacters"
                        ],
                        "ifLeftOut": true,
                        "lookup": "youtubeVideoCategories",
                        "maxByteSize": 1000000,
                        "maxLength": 1,
                        "maximum": 1,
                        "minimum": 1,
                        "name": "name",
                        "pattern": "pattern",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values",
                          "values"
                        ]
                      }
                    ],
                    "name": "youtubeVideoCategories",
                    "paged": true,
                    "platform": "x"
                  }
                ],
                "media": {
                  "altText": {
                    "maxLength": 1,
                    "shown": true
                  },
                  "formats": [
                    {
                      "contentType": "image/gif",
                      "kind": "image",
                      "maxAspectRatio": 1.1,
                      "maxByteSize": 1000000,
                      "maxDurationMs": 1,
                      "maxMediaWith": 1,
                      "maxPixels": 1,
                      "maxSide": 1,
                      "maxSideSum": 1,
                      "minAspectRatio": 1.1,
                      "minByteSize": 1000000,
                      "minDurationMs": 1,
                      "minSide": 1
                    },
                    {
                      "contentType": "image/gif",
                      "kind": "image",
                      "maxAspectRatio": 1.1,
                      "maxByteSize": 1000000,
                      "maxDurationMs": 1,
                      "maxMediaWith": 1,
                      "maxPixels": 1,
                      "maxSide": 1,
                      "maxSideSum": 1,
                      "minAspectRatio": 1.1,
                      "minByteSize": 1000000,
                      "minDurationMs": 1,
                      "minSide": 1
                    }
                  ],
                  "maxCount": 1,
                  "maxTotalByteSize": 1000000,
                  "maxVideos": 1,
                  "mixesKinds": true,
                  "required": true
                },
                "options": {
                  "constraints": [
                    {
                      "_tag": "needsOneOf",
                      "field": "field",
                      "oneOf": [
                        "oneOf",
                        "oneOf"
                      ]
                    },
                    {
                      "_tag": "needsOneOf",
                      "field": "field",
                      "oneOf": [
                        "oneOf",
                        "oneOf"
                      ]
                    }
                  ],
                  "fields": [
                    {
                      "contentTypes": [
                        "contentTypes",
                        "contentTypes"
                      ],
                      "forbiddenCharacters": [
                        "forbiddenCharacters",
                        "forbiddenCharacters"
                      ],
                      "ifLeftOut": true,
                      "lookup": "youtubeVideoCategories",
                      "maxByteSize": 1000000,
                      "maxLength": 1,
                      "maximum": 1,
                      "minimum": 1,
                      "name": "name",
                      "pattern": "pattern",
                      "required": true,
                      "type": "boolean",
                      "values": [
                        "values",
                        "values"
                      ]
                    },
                    {
                      "contentTypes": [
                        "contentTypes",
                        "contentTypes"
                      ],
                      "forbiddenCharacters": [
                        "forbiddenCharacters",
                        "forbiddenCharacters"
                      ],
                      "ifLeftOut": true,
                      "lookup": "youtubeVideoCategories",
                      "maxByteSize": 1000000,
                      "maxLength": 1,
                      "maximum": 1,
                      "minimum": 1,
                      "name": "name",
                      "pattern": "pattern",
                      "required": true,
                      "type": "boolean",
                      "values": [
                        "values",
                        "values"
                      ]
                    }
                  ]
                },
                "platform": "x",
                "poll": {
                  "choiceLimit": {
                    "maximum": 1,
                    "unit": "graphemes"
                  },
                  "durationMinutes": {
                    "maximum": 1,
                    "minimum": 1
                  },
                  "maxChoices": 1,
                  "minChoices": 1,
                  "multipleChoice": true
                },
                "postFormats": [
                  {
                    "description": "description",
                    "media": {
                      "altText": {
                        "maxLength": 1,
                        "shown": true
                      },
                      "formats": [
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        },
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        }
                      ],
                      "maxCount": 1,
                      "maxTotalByteSize": 1000000,
                      "maxVideos": 1,
                      "mixesKinds": true,
                      "required": true
                    },
                    "name": "name",
                    "sendsText": true
                  },
                  {
                    "description": "description",
                    "media": {
                      "altText": {
                        "maxLength": 1,
                        "shown": true
                      },
                      "formats": [
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        },
                        {
                          "contentType": "image/gif",
                          "kind": "image",
                          "maxAspectRatio": 1.1,
                          "maxByteSize": 1000000,
                          "maxDurationMs": 1,
                          "maxMediaWith": 1,
                          "maxPixels": 1,
                          "maxSide": 1,
                          "maxSideSum": 1,
                          "minAspectRatio": 1.1,
                          "minByteSize": 1000000,
                          "minDurationMs": 1,
                          "minSide": 1
                        }
                      ],
                      "maxCount": 1,
                      "maxTotalByteSize": 1000000,
                      "maxVideos": 1,
                      "mixesKinds": true,
                      "required": true
                    },
                    "name": "name",
                    "sendsText": true
                  }
                ],
                "text": {
                  "forbiddenCharacters": [
                    "forbiddenCharacters",
                    "forbiddenCharacters"
                  ],
                  "limits": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "limitsWithMedia": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "maxHashtags": 1,
                  "maxLinks": 1,
                  "maxMentions": 1
                },
                "version": 1
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/capabilities")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.Capabilities.PlatformsAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "analytics": {
                  "accountNumbers": [
                    "followers",
                    "following",
                    "posts"
                  ],
                  "perPost": true,
                  "postCounts": [
                    "likes",
                    "reposts",
                    "replies",
                    "quotes"
                  ]
                },
                "followUps": {
                  "commentNeeds": "pageAdministrator",
                  "commentTextLimits": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ],
                  "kind": "thread",
                  "maxCount": 24
                },
                "livePost": {
                  "edit": false,
                  "editBlockedBy": "noApi",
                  "unpublish": true,
                  "unpublishBlockedBy": "noApi"
                },
                "lookups": [
                  {
                    "fills": [
                      "fills"
                    ],
                    "input": [
                      {
                        "contentTypes": [
                          "contentTypes"
                        ],
                        "forbiddenCharacters": [
                          "forbiddenCharacters"
                        ],
                        "name": "name",
                        "required": true,
                        "type": "boolean",
                        "values": [
                          "values"
                        ]
                      }
                    ],
                    "name": "youtubeVideoCategories",
                    "paged": true,
                    "platform": "x"
                  }
                ],
                "media": {
                  "altText": {
                    "maxLength": 2000,
                    "shown": true
                  },
                  "formats": [
                    {
                      "contentType": "image/jpeg",
                      "kind": "image",
                      "maxByteSize": 2000000,
                      "maxMediaWith": 4
                    },
                    {
                      "contentType": "video/mp4",
                      "kind": "video",
                      "maxByteSize": 300000000,
                      "maxDurationMs": 180000,
                      "maxMediaWith": 1
                    }
                  ],
                  "maxCount": 4,
                  "maxTotalByteSize": 1000000,
                  "maxVideos": 1,
                  "mixesKinds": false,
                  "required": false
                },
                "options": {
                  "constraints": [
                    {
                      "_tag": "neededWith",
                      "field": "field",
                      "other": "other",
                      "values": [
                        "values"
                      ]
                    }
                  ],
                  "fields": [
                    {
                      "contentTypes": [
                        "contentTypes"
                      ],
                      "forbiddenCharacters": [
                        "forbiddenCharacters"
                      ],
                      "ifLeftOut": "everyone",
                      "name": "replies",
                      "required": false,
                      "type": "choice",
                      "values": [
                        "everyone",
                        "nobody",
                        "limited"
                      ]
                    }
                  ]
                },
                "platform": "bluesky",
                "poll": {
                  "choiceLimit": {
                    "maximum": 1,
                    "unit": "graphemes"
                  },
                  "durationMinutes": {
                    "maximum": 1,
                    "minimum": 1
                  },
                  "maxChoices": 1,
                  "minChoices": 1,
                  "multipleChoice": true
                },
                "postFormats": [
                  {
                    "description": "description",
                    "media": {
                      "altText": {
                        "maxLength": 1
                      },
                      "formats": [
                        {
                          "contentType": "image/gif",
                          "kind": "image"
                        }
                      ],
                      "maxCount": 1,
                      "required": true
                    },
                    "name": "name",
                    "sendsText": true
                  }
                ],
                "text": {
                  "forbiddenCharacters": [
                    "forbiddenCharacters"
                  ],
                  "limits": [
                    {
                      "maximum": 300,
                      "unit": "graphemes"
                    },
                    {
                      "maximum": 65536,
                      "unit": "utf16Units"
                    }
                  ],
                  "limitsWithMedia": [
                    {
                      "maximum": 1,
                      "unit": "graphemes"
                    }
                  ]
                },
                "version": 1
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/capabilities")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.Capabilities.PlatformsAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
