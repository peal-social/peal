using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UnpublishTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "changes": [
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
                },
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
              ],
              "refused": [
                {
                  "reason": "notPublished",
                  "targetId": "targetId"
                },
                {
                  "reason": "notPublished",
                  "targetId": "targetId"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/unpublish")
                    .UsingPost()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.UnpublishAsync(
            new UnpublishPostsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "changes": [
                {
                  "alreadyGone": true,
                  "id": "019a7e45-6e7f-7a81-bc92-0d1e2f3a4b5c",
                  "kind": "unpublish",
                  "partsLeft": 1,
                  "postId": "019a6d2e-4c1b-7a3f-8e2d-1b9c4f7a2e10",
                  "requestedAt": "2026-11-21T10:15:02.000Z",
                  "status": "pending",
                  "targetId": "019a6d2e-4c1c-7b40-9f3e-2c0d5a8b3f21"
                }
              ],
              "refused": [
                {
                  "reason": "notSupported",
                  "targetId": "019a6d2e-4c1d-7c51-a04f-3d1e6b9c4032"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/postId/unpublish")
                    .UsingPost()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.UnpublishAsync(
            new UnpublishPostsRequest { PostId = "postId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
