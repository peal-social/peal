using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class EditTargetTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "text": "x"
            }
            """;

        const string mockResponse = """
            {
              "alreadyGone": true,
              "code": "code",
              "finishedAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "kind": "unpublish",
              "partsLeft": 1,
              "postId": "postId",
              "requestedAt": "2024-01-15T09:30:00.000Z",
              "status": "pending",
              "targetId": "targetId"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/targets/targetId/edit")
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

        var response = await Client.Posts.EditTargetAsync(
            new LivePostEdit
            {
                PostId = "postId",
                TargetId = "targetId",
                Part = null,
                Text = "x",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "part": 0,
              "text": "Our winter blend is back on Friday. Free tasting from 8am! #coffee"
            }
            """;

        const string mockResponse = """
            {
              "alreadyGone": true,
              "finishedAt": "2026-11-21T10:15:09.000Z",
              "id": "019a7e45-6e7f-7a81-bc92-0d1e2f3a4b5c",
              "kind": "unpublish",
              "partsLeft": 0,
              "postId": "019a6d2e-4c1b-7a3f-8e2d-1b9c4f7a2e10",
              "requestedAt": "2026-11-21T10:15:02.000Z",
              "status": "done",
              "targetId": "019a6d2e-4c1c-7b40-9f3e-2c0d5a8b3f21"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/targets/targetId/edit")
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

        var response = await Client.Posts.EditTargetAsync(
            new LivePostEdit
            {
                PostId = "postId",
                TargetId = "targetId",
                Part = 0,
                Text = "Our winter blend is back on Friday. Free tasting from 8am! #coffee",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
