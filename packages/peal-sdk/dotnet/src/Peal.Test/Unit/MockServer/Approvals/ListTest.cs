using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Approvals;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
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
              {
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
              }
            ]
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/approvals").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Approvals.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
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
                "status": "pending",
                "subjectHash": "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e"
              }
            ]
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/approvals").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Approvals.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
