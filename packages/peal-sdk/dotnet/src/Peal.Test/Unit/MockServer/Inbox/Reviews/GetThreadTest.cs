using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Reviews;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetThreadTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "abilities": {
                "read": "available",
                "reply": "available",
                "withdraw": "available"
              },
              "platform": "x",
              "replies": [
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
                },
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
              ],
              "reviews": [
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
                },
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
              ],
              "thread": {
                "averageRating": "Infinity",
                "channelId": "channelId",
                "id": "id",
                "kind": "reviews",
                "lastCollectedAt": "2024-01-15T09:30:00.000Z",
                "lastReviewAt": "2024-01-15T09:30:00.000Z",
                "reviews": 1,
                "totalReviewCount": 1,
                "unanswered": 1
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/threads/threadId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Reviews.GetThreadAsync(
            new GetThreadReviewsRequest { ThreadId = "threadId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "abilities": {
                "read": "available",
                "reply": "available",
                "withdraw": "available"
              },
              "platform": "googleBusiness",
              "replies": [
                {
                  "authorId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29",
                  "createdAt": "2026-11-06T12:10:00.000Z",
                  "id": "019a4c51-8c9d-7abd-9b2c-6d1e4f8a5b0c",
                  "reviewId": "019a4c50-5a6b-7d8a-8e9f-3a8b0c5d1e7f",
                  "status": "sending",
                  "text": "Thank you, Jordan. See you soon!",
                  "threadId": "019a4c50-3e4f-7c79-9d8e-2f7a9b4c0d6e"
                }
              ],
              "reviews": [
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
              ],
              "thread": {
                "averageRating": 4.6,
                "channelId": "019a4c22-7b8c-7fac-8a1b-5c0d3e7f4a9b",
                "id": "019a4c50-3e4f-7c79-9d8e-2f7a9b4c0d6e",
                "kind": "reviews",
                "lastCollectedAt": "2026-11-06T11:27:00.000Z",
                "lastReviewAt": "2026-11-06T07:40:00.000Z",
                "reviews": 12,
                "totalReviewCount": 87,
                "unanswered": 2
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/reviews/threads/threadId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Reviews.GetThreadAsync(
            new GetThreadReviewsRequest { ThreadId = "threadId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
