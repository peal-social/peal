using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;
using Peal.Workspace;

namespace Peal.Test.Unit.MockServer.Workspace.Activity;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "actor": {
                    "_tag": "user",
                    "userId": "userId"
                  },
                  "application": {
                    "id": "id",
                    "name": "name"
                  },
                  "errorCode": "errorCode",
                  "id": "id",
                  "impersonated": true,
                  "objectIds": {
                    "objectIds": "objectIds"
                  },
                  "occurredAt": "2024-01-15T09:30:00.000Z",
                  "operation": "operation",
                  "requestId": "requestId",
                  "status": 1,
                  "via": "session"
                },
                {
                  "actor": {
                    "_tag": "user",
                    "userId": "userId"
                  },
                  "application": {
                    "id": "id",
                    "name": "name"
                  },
                  "errorCode": "errorCode",
                  "id": "id",
                  "impersonated": true,
                  "objectIds": {
                    "objectIds": "objectIds"
                  },
                  "occurredAt": "2024-01-15T09:30:00.000Z",
                  "operation": "operation",
                  "requestId": "requestId",
                  "status": 1,
                  "via": "session"
                }
              ],
              "nextCursor": "nextCursor"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/activity")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Activity.ListAsync(new ListActivityRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "items": [
                {
                  "actor": {
                    "_tag": "apiKey",
                    "apiKeyId": "apiKeyId"
                  },
                  "application": {
                    "id": "019a5f2e-8c1d-7a3b-9e4f-6a7b8c9d0e1f",
                    "name": "Order desk sync"
                  },
                  "id": "019ae5c1-2d3e-7f4a-8b5c-6d7e8f9a0b1c",
                  "impersonated": false,
                  "objectIds": {
                    "postId": "019ad3c2-5e41-7b8a-9f02-3c6d1e7a4b58"
                  },
                  "occurredAt": "2026-11-24T09:12:00.000Z",
                  "operation": "posts.schedule",
                  "requestId": "req_synthetic_7f3a2c",
                  "status": 200,
                  "via": "apiKey"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/activity")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Activity.ListAsync(new ListActivityRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }
}
