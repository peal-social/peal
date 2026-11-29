using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Reviews;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ReplyTest : BaseMockServerTest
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
              "authorId": "authorId",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "reason": "channelUnavailable",
              "reviewId": "reviewId",
              "settledAt": "2024-01-15T09:30:00.000Z",
              "status": "sending",
              "text": "text",
              "threadId": "threadId"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/reviewId/reply")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Reviews.ReplyAsync(
            new NewInboxReviewReply { ReviewId = "reviewId", Text = "x" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "text": "Thank you, Jordan. See you soon!"
            }
            """;

        const string mockResponse = """
            {
              "authorId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
              "createdAt": "2026-11-06T12:10:00.000Z",
              "id": "019a4c51-8c9d-7abd-9b2c-6d1e4f8a5b0c",
              "reviewId": "019a4c50-5a6b-7d8a-8e9f-3a8b0c5d1e7f",
              "status": "sending",
              "text": "Thank you, Jordan. See you soon!",
              "threadId": "019a4c50-3e4f-7c79-9d8e-2f7a9b4c0d6e"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/reviewId/reply")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Reviews.ReplyAsync(
            new NewInboxReviewReply
            {
                ReviewId = "reviewId",
                Text = "Thank you, Jordan. See you soon!",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
