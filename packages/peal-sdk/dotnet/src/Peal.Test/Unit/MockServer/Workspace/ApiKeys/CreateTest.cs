using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;
using Peal.Workspace;

namespace Peal.Test.Unit.MockServer.Workspace.ApiKeys;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "name": "x",
              "permissions": [
                "activity:read",
                "activity:read"
              ]
            }
            """;

        const string mockResponse = """
            {
              "apiKey": {
                "createdAt": "2024-01-15T09:30:00.000Z",
                "createdBy": {
                  "id": "id",
                  "name": "name"
                },
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "name": "name",
                "permissions": [
                  "activity:read",
                  "activity:read"
                ],
                "start": "start"
              },
              "key": "key"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/api-keys")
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

        var response = await Client.Workspace.ApiKeys.CreateAsync(
            new NewApiKey
            {
                ExpiresInDays = null,
                Name = "x",
                Permissions = new List<Permission>()
                {
                    Permission.ActivityRead,
                    Permission.ActivityRead,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "expiresInDays": 90,
              "name": "Order desk sync",
              "permissions": [
                "post:read",
                "post:create",
                "post:schedule"
              ]
            }
            """;

        const string mockResponse = """
            {
              "apiKey": {
                "createdAt": "2026-11-04T10:00:00.000Z",
                "createdBy": {
                  "id": "7c1e9a42-3b5d-4f86-a0c2-9d4e6b8f1a37",
                  "name": "Ada Moreau"
                },
                "expiresAt": "2027-02-02T10:00:00.000Z",
                "id": "019a5f2e-8c1d-7a3b-9e4f-6a7b8c9d0e1f",
                "name": "Order desk sync",
                "permissions": [
                  "post:read",
                  "post:create",
                  "post:schedule"
                ],
                "start": "peal_k3Xq"
              },
              "key": "peal_k3Xq_synthetic_example_key"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/api-keys")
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

        var response = await Client.Workspace.ApiKeys.CreateAsync(
            new NewApiKey
            {
                ExpiresInDays = 90,
                Name = "Order desk sync",
                Permissions = new List<Permission>()
                {
                    Permission.PostRead,
                    Permission.PostCreate,
                    Permission.PostSchedule,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
