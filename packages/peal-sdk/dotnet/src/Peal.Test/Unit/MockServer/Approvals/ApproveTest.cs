using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Approvals;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ApproveTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "approvalId": "approvalId",
              "subjectHash": "subjectHash"
            }
            """;

        const string mockResponse = """
            {
              "approval": {
                "decision": {
                  "at": "2024-01-15T09:30:00.000Z",
                  "by": {
                    "kind": "member",
                    "linkId": "linkId",
                    "name": "name",
                    "userId": "userId"
                  }
                },
                "id": "id",
                "postId": "postId",
                "requestedAt": "2024-01-15T09:30:00.000Z",
                "requestedBy": "requestedBy",
                "requestedByName": "requestedByName",
                "requestedVia": "member",
                "schedule": {
                  "at": "2024-01-15T09:30:00.000Z",
                  "timeZone": "timeZone"
                },
                "status": "pending",
                "subjectHash": "subjectHash"
              },
              "late": true
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId/approve")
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

        var response = await Client.Approvals.ApproveAsync(
            new ApprovalDecision
            {
                PostId = "postId",
                ApprovalId = "approvalId",
                SubjectHash = "subjectHash",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "approvalId": "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a",
              "subjectHash": "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e"
            }
            """;

        const string mockResponse = """
            {
              "approval": {
                "decision": {
                  "at": "2026-11-08T09:00:00.000Z",
                  "by": {
                    "kind": "member",
                    "name": "Robin Clarke",
                    "userId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29"
                  }
                },
                "id": "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a",
                "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
                "requestedAt": "2026-11-07T15:00:00.000Z",
                "requestedBy": "019a4c1f-4d9e-7f57-9b6c-0d5e7f2a8b4d",
                "requestedByName": "Casey Martin",
                "requestedVia": "member",
                "schedule": {
                  "at": "2026-11-10T08:00:00.000Z",
                  "timeZone": "Europe/Paris"
                },
                "status": "approved",
                "subjectHash": "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e"
              },
              "late": false
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId/approve")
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

        var response = await Client.Approvals.ApproveAsync(
            new ApprovalDecision
            {
                PostId = "postId",
                ApprovalId = "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a",
                SubjectHash = "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
