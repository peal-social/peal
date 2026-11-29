using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Reviews;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SetAnsweredTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "answered": true
            }
            """;

        const string mockResponse = """
            {
              "id": "id",
              "markedAnswered": true,
              "photos": 1,
              "rating": 1,
              "receivedAt": "2024-01-15T09:30:00.000Z",
              "reply": {
                "moderation": "pending",
                "text": "text",
                "updatedAt": "2024-01-15T09:30:00.000Z"
              },
              "reviewerName": "reviewerName",
              "state": "new",
              "text": "text",
              "threadId": "threadId",
              "updatedAt": "2024-01-15T09:30:00.000Z",
              "writtenAt": "2024-01-15T09:30:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/reviewId/answered")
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

        var response = await Client.Inbox.Reviews.SetAnsweredAsync(
            new SetAnsweredReviewsRequest { ReviewId = "reviewId", Answered = true }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "answered": true
            }
            """;

        const string mockResponse = """
            {
              "id": "019a4c50-5a6b-7d8a-8e9f-3a8b0c5d1e7f",
              "markedAnswered": false,
              "photos": 1,
              "rating": 5,
              "receivedAt": "2026-11-06T08:27:00.000Z",
              "reviewerName": "Jordan Lee",
              "state": "new",
              "text": "Friendly staff and the best flat white in town.",
              "threadId": "019a4c50-3e4f-7c79-9d8e-2f7a9b4c0d6e",
              "updatedAt": "2026-11-06T07:40:00.000Z",
              "writtenAt": "2026-11-06T07:40:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/reviewId/answered")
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

        var response = await Client.Inbox.Reviews.SetAnsweredAsync(
            new SetAnsweredReviewsRequest { ReviewId = "reviewId", Answered = true }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
