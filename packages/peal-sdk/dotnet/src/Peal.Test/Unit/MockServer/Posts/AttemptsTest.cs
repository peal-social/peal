using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class AttemptsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "attempt": 1,
                "finishedAt": "2024-01-15T09:30:00.000Z",
                "part": 1,
                "refusalCode": "refusalCode",
                "result": "published",
                "retryAt": "2024-01-15T09:30:00.000Z",
                "round": 1,
                "startedAt": "2024-01-15T09:30:00.000Z",
                "targetId": "targetId"
              },
              {
                "attempt": 1,
                "finishedAt": "2024-01-15T09:30:00.000Z",
                "part": 1,
                "refusalCode": "refusalCode",
                "result": "published",
                "retryAt": "2024-01-15T09:30:00.000Z",
                "round": 1,
                "startedAt": "2024-01-15T09:30:00.000Z",
                "targetId": "targetId"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/attempts")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.AttemptsAsync(
            new AttemptsPostsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "attempt": 1,
                "finishedAt": "2026-11-20T09:00:04.000Z",
                "part": 0,
                "result": "published",
                "round": 1,
                "startedAt": "2026-11-20T09:00:01.000Z",
                "targetId": "019a6d2e-4c1c-7b40-9f3e-2c0d5a8b3f21"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/attempts")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.AttemptsAsync(
            new AttemptsPostsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
