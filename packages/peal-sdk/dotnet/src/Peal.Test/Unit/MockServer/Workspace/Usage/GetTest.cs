using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;
using Peal.Workspace;

namespace Peal.Test.Unit.MockServer.Workspace.Usage;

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
                "assistantRequests": {
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                },
                "channels": 1,
                "mediaStorage": 1000000,
                "members": 1,
                "scheduledPosts": {
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                }
              },
              "days": [
                {
                  "assistantImages": 1,
                  "assistantRequests": 1,
                  "billableAccounts": 1,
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
                  "mediaStorage": 1000000,
                  "members": 1,
                  "outboundMessages": 1,
                  "publishedPosts": 1
                },
                {
                  "assistantImages": 1,
                  "assistantRequests": 1,
                  "billableAccounts": 1,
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
                  "mediaStorage": 1000000,
                  "members": 1,
                  "outboundMessages": 1,
                  "publishedPosts": 1
                }
              ],
              "period": {
                "from": "2023-01-15",
                "to": "2023-01-15"
              },
              "plan": "free",
              "sharedWith": {
                "partnerWorkspaceId": "partnerWorkspaceId"
              },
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
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/usage")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Usage.GetAsync(new GetUsageRequest());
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
                "assistantRequests": {
                  "resetsAt": "2026-11-25T00:00:00.000Z",
                  "used": 6
                },
                "channels": 4,
                "mediaStorage": 734003200,
                "members": 3,
                "scheduledPosts": {
                  "resetsAt": "2026-12-01T00:00:00.000Z",
                  "used": 41
                }
              },
              "days": [
                {
                  "assistantImages": 0,
                  "assistantRequests": 6,
                  "billableAccounts": 4,
                  "byPlatform": [
                    {
                      "platform": "mastodon",
                      "posts": 3
                    }
                  ],
                  "channels": 4,
                  "day": "2026-11-23",
                  "mediaStorage": 734003200,
                  "members": 3,
                  "outboundMessages": 12,
                  "publishedPosts": 3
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
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/usage")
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

        var response = await Client.Workspace.Usage.GetAsync(
            new GetUsageRequest
            {
                From = new DateOnly(2026, 11, 29),
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
