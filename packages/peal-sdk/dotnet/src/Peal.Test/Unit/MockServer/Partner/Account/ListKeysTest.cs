using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner.Account;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListKeysTest : BaseMockServerTest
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
                "scopes": [
                  "workspaces:read",
                  "workspaces:read"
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
                "scopes": [
                  "workspaces:read",
                  "workspaces:read"
                ],
                "start": "start"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account/keys")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.ListKeysAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "createdAt": "2026-10-02T09:00:00.000Z",
                "createdBy": {
                  "id": "7c1e9a42-3b5d-4f86-a0c2-9d4e6b8f1a37",
                  "name": "Ada Moreau"
                },
                "id": "019a2b3d-6f7a-7b8c-9d0e-1f2a3b4c5d6e",
                "name": "Production backend",
                "permissions": [
                  "channel:read",
                  "post:create",
                  "post:schedule"
                ],
                "scopes": [
                  "workspaces:read",
                  "workspaces:write"
                ],
                "start": "peal_partner_Vb2"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account/keys")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.ListKeysAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
