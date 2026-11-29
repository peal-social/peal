using global::System.Globalization;
using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Articles;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "body": {
                "content": [
                  {
                    "key": "value"
                  },
                  {
                    "key": "value"
                  }
                ],
                "type": "doc"
              },
              "title": "title",
              "channelId": "channelId"
            }
            """;

        const string mockResponse = """
            {
              "authorId": "authorId",
              "body": {
                "content": [
                  {
                    "key": "value"
                  },
                  {
                    "key": "value"
                  }
                ],
                "type": "doc"
              },
              "categories": [
                "categories",
                "categories"
              ],
              "channelId": "channelId",
              "coverMediaId": "coverMediaId",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "excerpt": "excerpt",
              "id": "id",
              "siteStatus": "publish",
              "state": {
                "_tag": "draft"
              },
              "tags": [
                "tags",
                "tags"
              ],
              "title": "title",
              "updatedAt": "2024-01-15T09:30:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/articles")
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

        var response = await Client.Articles.CreateAsync(
            new NewArticle
            {
                Body = new ArticleBody
                {
                    Content = new List<object>()
                    {
                        new Dictionary<object, object?>() { { "key", "value" } },
                        new Dictionary<object, object?>() { { "key", "value" } },
                    },
                    Type = ArticleBodyType.Doc,
                },
                Categories = null,
                CoverMediaId = null,
                Excerpt = null,
                SiteStatus = null,
                Tags = null,
                Title = "title",
                ChannelId = "channelId",
                Schedule = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "body": {
                "content": [
                  {
                    "content": [
                      {
                        "text": "Our winter menu",
                        "type": "text"
                      }
                    ],
                    "type": "heading",
                    "attrs": {
                      "level": 2
                    }
                  },
                  {
                    "content": [
                      {
                        "text": "Three new drinks arrive at Harbour Coffee this week.",
                        "type": "text"
                      }
                    ],
                    "type": "paragraph"
                  }
                ],
                "type": "doc"
              },
              "categories": [
                "News"
              ],
              "coverMediaId": "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
              "excerpt": "Three new drinks for the cold months.",
              "tags": [
                "winter",
                "menu"
              ],
              "title": "Our winter menu is here",
              "channelId": "019a3c90-6f15-7b2d-9e48-c1a7d3f05b62",
              "schedule": {
                "at": "2026-11-12T08:00:00.000Z",
                "timeZone": "Europe/Paris"
              }
            }
            """;

        const string mockResponse = """
            {
              "authorId": "019a3b7f-1d24-7e8a-b5c6-0f2d4a9e1c37",
              "body": {
                "content": [
                  {
                    "content": [
                      {
                        "text": "Our winter menu",
                        "type": "text"
                      }
                    ],
                    "type": "heading",
                    "attrs": {
                      "level": 2
                    }
                  },
                  {
                    "content": [
                      {
                        "text": "Three new drinks arrive at Harbour Coffee this week.",
                        "type": "text"
                      }
                    ],
                    "type": "paragraph"
                  }
                ],
                "type": "doc"
              },
              "categories": [
                "News"
              ],
              "channelId": "019a3c90-6f15-7b2d-9e48-c1a7d3f05b62",
              "coverMediaId": "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
              "createdAt": "2026-11-05T14:00:00.000Z",
              "excerpt": "Three new drinks for the cold months.",
              "id": "019a5a41-2b9c-7d06-8c3e-5e7f1a2b4d98",
              "siteStatus": "publish",
              "state": {
                "_tag": "scheduled",
                "scheduledAt": "2024-01-15T09:30:00.000Z",
                "timeZone": "timeZone"
              },
              "tags": [
                "winter",
                "menu"
              ],
              "title": "Our winter menu is here",
              "updatedAt": "2026-11-05T14:20:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/articles")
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

        var response = await Client.Articles.CreateAsync(
            new NewArticle
            {
                Body = new ArticleBody
                {
                    Content = new List<object>()
                    {
                        new Dictionary<object, object?>()
                        {
                            {
                                "attrs",
                                new Dictionary<object, object?>() { { "level", 2 } }
                            },
                            {
                                "content",
                                new List<object?>()
                                {
                                    new Dictionary<object, object?>()
                                    {
                                        { "text", "Our winter menu" },
                                        { "type", "text" },
                                    },
                                }
                            },
                            { "type", "heading" },
                        },
                        new Dictionary<object, object?>()
                        {
                            {
                                "content",
                                new List<object?>()
                                {
                                    new Dictionary<object, object?>()
                                    {
                                        {
                                            "text",
                                            "Three new drinks arrive at Harbour Coffee this week."
                                        },
                                        { "type", "text" },
                                    },
                                }
                            },
                            { "type", "paragraph" },
                        },
                    },
                    Type = ArticleBodyType.Doc,
                },
                Categories = new List<string>() { "News" },
                CoverMediaId = "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
                Excerpt = "Three new drinks for the cold months.",
                Tags = new List<string>() { "winter", "menu" },
                Title = "Our winter menu is here",
                ChannelId = "019a3c90-6f15-7b2d-9e48-c1a7d3f05b62",
                Schedule = new ArticleTime
                {
                    At = DateTime.Parse(
                        "2026-11-12T08:00:00.000Z",
                        null,
                        DateTimeStyles.AdjustToUniversal
                    ),
                    TimeZone = "Europe/Paris",
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
