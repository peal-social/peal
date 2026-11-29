using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Approvals;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateLinkTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "access": "view"
            }
            """;

        const string mockResponse = """
            {
              "link": {
                "access": "view",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "createdBy": "createdBy",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "postId": "postId",
                "revokedAt": "2024-01-15T09:30:00.000Z",
                "status": "active"
              },
              "token": "token",
              "url": "url"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId/links")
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

        var response = await Client.Approvals.CreateLinkAsync(
            new NewReviewLink
            {
                PostId = "postId",
                Access = ReviewLinkAccess.View,
                ExpiresInHours = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "access": "comment",
              "expiresInHours": 336
            }
            """;

        const string mockResponse = """
            {
              "link": {
                "access": "comment",
                "createdAt": "2026-11-07T15:05:00.000Z",
                "createdBy": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
                "expiresAt": "2026-11-21T15:05:00.000Z",
                "id": "019a4c60-8d9e-7fac-8a1b-5c0d2e7f3a9b",
                "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
                "status": "active"
              },
              "token": "synthetic-review-token-4f8a2c6e",
              "url": "https://app.example.com/review#synthetic-review-token-4f8a2c6e"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId/links")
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

        var response = await Client.Approvals.CreateLinkAsync(
            new NewReviewLink
            {
                PostId = "postId",
                Access = ReviewLinkAccess.Comment,
                ExpiresInHours = 336,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
