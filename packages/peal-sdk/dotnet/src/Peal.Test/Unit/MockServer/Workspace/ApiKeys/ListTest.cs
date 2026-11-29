using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Workspace.ApiKeys;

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
              {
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
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/api-keys")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.ApiKeys.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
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
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/api-keys")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.ApiKeys.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
