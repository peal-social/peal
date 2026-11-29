using NUnit.Framework;
using Peal.Partner_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner.CustomerUsage;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "allowances": {
                "assistantRequests": 1000000,
                "channels": 1000000,
                "mediaStorage": 1000000,
                "members": 1000000,
                "scheduledPosts": 1000000
              },
              "current": {
                "channels": 1,
                "workspaces": 1
              },
              "days": [
                {
                  "byPlatform": [
                    {
                      "platform": "x",
                      "posts": 1
                    },
                    {
                      "platform": "x",
                      "posts": 1
                    }
                  ],
                  "channels": 1,
                  "day": "2023-01-15",
                  "publishedPosts": 1,
                  "workspaces": 1
                },
                {
                  "byPlatform": [
                    {
                      "platform": "x",
                      "posts": 1
                    },
                    {
                      "platform": "x",
                      "posts": 1
                    }
                  ],
                  "channels": 1,
                  "day": "2023-01-15",
                  "publishedPosts": 1,
                  "workspaces": 1
                }
              ],
              "period": {
                "from": "2023-01-15",
                "to": "2023-01-15"
              },
              "plan": "free",
              "totals": {
                "assistantImages": 1,
                "billableAccountDays": 1000000,
                "byPlatform": [
                  {
                    "platform": "x",
                    "posts": 1
                  },
                  {
                    "platform": "x",
                    "posts": 1
                  }
                ],
                "channelDays": 1000000,
                "daysCounted": 1,
                "managedAds": 1,
                "meteredPosts": [
                  {
                    "month": "2023-01-15",
                    "platform": "x",
                    "posts": 1,
                    "postsWithLinks": 1
                  },
                  {
                    "month": "2023-01-15",
                    "platform": "x",
                    "posts": 1,
                    "postsWithLinks": 1
                  }
                ],
                "outboundMessages": 1,
                "publishedPosts": 1
              },
              "workspaces": {
                "next": "next",
                "total": 1,
                "workspaces": [
                  {
                    "assistantImages": 1,
                    "assistantRequests": 1,
                    "byPlatform": [
                      {
                        "platform": "x",
                        "posts": 1
                      },
                      {
                        "platform": "x",
                        "posts": 1
                      }
                    ],
                    "channelDays": 1000000,
                    "channels": 1,
                    "daysCounted": 1,
                    "managedAds": 1,
                    "externalId": "externalId",
                    "home": true,
                    "mediaStorage": 1000000,
                    "meteredPosts": [
                      {
                        "month": "2023-01-15",
                        "platform": "x",
                        "posts": 1,
                        "postsWithLinks": 1
                      },
                      {
                        "month": "2023-01-15",
                        "platform": "x",
                        "posts": 1,
                        "postsWithLinks": 1
                      }
                    ],
                    "name": "name",
                    "outboundMessages": 1,
                    "publishedPosts": 1,
                    "workspaceId": "workspaceId"
                  },
                  {
                    "assistantImages": 1,
                    "assistantRequests": 1,
                    "byPlatform": [
                      {
                        "platform": "x",
                        "posts": 1
                      },
                      {
                        "platform": "x",
                        "posts": 1
                      }
                    ],
                    "channelDays": 1000000,
                    "channels": 1,
                    "daysCounted": 1,
                    "managedAds": 1,
                    "externalId": "externalId",
                    "home": true,
                    "mediaStorage": 1000000,
                    "meteredPosts": [
                      {
                        "month": "2023-01-15",
                        "platform": "x",
                        "posts": 1,
                        "postsWithLinks": 1
                      },
                      {
                        "month": "2023-01-15",
                        "platform": "x",
                        "posts": 1,
                        "postsWithLinks": 1
                      }
                    ],
                    "name": "name",
                    "outboundMessages": 1,
                    "publishedPosts": 1,
                    "workspaceId": "workspaceId"
                  }
                ]
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/customer-usage")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.CustomerUsage.GetAsync(new GetCustomerUsageRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "allowances": {
                "mediaStorage": 20000000000
              },
              "current": {
                "channels": 14,
                "workspaces": 6
              },
              "days": [
                {
                  "byPlatform": [
                    {
                      "platform": "mastodon",
                      "posts": 3
                    }
                  ],
                  "channels": 14,
                  "day": "2026-11-23",
                  "publishedPosts": 3,
                  "workspaces": 6
                }
              ],
              "period": {
                "from": "2026-11-23",
                "to": "2026-11-23"
              },
              "plan": "payAsYouGo",
              "totals": {
                "assistantImages": 0,
                "billableAccountDays": 96,
                "byPlatform": [
                  {
                    "platform": "mastodon",
                    "posts": 3
                  }
                ],
                "channelDays": 4,
                "daysCounted": 1,
                "managedAds": 0,
                "meteredPosts": [
                  {
                    "month": "2026-11-29",
                    "platform": "x",
                    "posts": 1,
                    "postsWithLinks": 1
                  }
                ],
                "outboundMessages": 12,
                "publishedPosts": 3
              },
              "workspaces": {
                "total": 6,
                "workspaces": [
                  {
                    "assistantImages": 0,
                    "assistantRequests": 6,
                    "byPlatform": [
                      {
                        "platform": "mastodon",
                        "posts": 3
                      }
                    ],
                    "channelDays": 3,
                    "channels": 3,
                    "daysCounted": 1,
                    "managedAds": 0,
                    "externalId": "cust_4821",
                    "home": false,
                    "mediaStorage": 52428800,
                    "meteredPosts": [
                      {
                        "month": "2026-11-29",
                        "platform": "x",
                        "posts": 1,
                        "postsWithLinks": 1
                      }
                    ],
                    "name": "Harbour Coffee",
                    "outboundMessages": 12,
                    "publishedPosts": 3,
                    "workspaceId": "8a3c5e7f-9b1d-4f2a-a4c6-e8f0a2b4c6d8"
                  }
                ]
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/customer-usage")
                    .WithParam("from", "2026-11-29")
                    .WithParam("to", "2026-11-29")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.CustomerUsage.GetAsync(
            new GetCustomerUsageRequest
            {
                From = new DateOnly(2026, 11, 29),
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
