using NUnit.Framework;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.Feeds;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class PreviewTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "url": "url"
            }
            """;

        const string mockResponse = """
            {
              "items": [
                {
                  "link": "link",
                  "picture": "picture",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "summary": "summary",
                  "text": "text",
                  "title": "title"
                },
                {
                  "link": "link",
                  "picture": "picture",
                  "publishedAt": "2024-01-15T09:30:00.000Z",
                  "summary": "summary",
                  "text": "text",
                  "title": "title"
                }
              ],
              "title": "title"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/feeds/preview")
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

        var response = await Client.Automations.Feeds.PreviewAsync(
            new FeedPreviewRequest { Template = null, Url = "url" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "template": "New on the blog: {title}\n\n{link}",
              "url": "https://blog.example.com/feed.xml"
            }
            """;

        const string mockResponse = """
            {
              "items": [
                {
                  "link": "https://blog.example.com/posts/winter-blend",
                  "picture": "https://blog.example.com/images/winter-blend.jpg",
                  "publishedAt": "2026-11-20T13:45:00.000Z",
                  "summary": "Our winter blend is back, roasted a little darker this year.",
                  "text": "New on the blog: Our winter blend is back\n\nhttps://blog.example.com/posts/winter-blend",
                  "title": "Our winter blend is back"
                }
              ],
              "title": "Harbour Coffee journal"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/feeds/preview")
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

        var response = await Client.Automations.Feeds.PreviewAsync(
            new FeedPreviewRequest
            {
                Template = "New on the blog: {title}\n\n{link}",
                Url = "https://blog.example.com/feed.xml",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
